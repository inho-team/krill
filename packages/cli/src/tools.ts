import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  checkToolFiles,
  CliTool,
  CliToolSaved,
  CliToolSource,
  TOOL_MAX_BYTES,
  TOOL_MAX_FILES,
  toolCanonical,
  ToolName,
  ToolRef,
  ToolRefused,
  type ToolFiles,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, integer, json, text, UsageError } from './args.js'
import { call, CliError } from './client.js'
import { fields, print, query, row } from './lookup.js'
import type { Io } from './run.js'

const One = z.object({ tool: CliTool })
const Many = z.object({ tools: z.array(CliTool) })

const STATE: Record<CliTool['state'], string> = {
  approved: '승인',
  pending: '승인 대기',
  rejected: '거절',
  off: '꺼짐',
}
const TIMEOUT_DEFAULT_S = 600
const TIMEOUT_MAX_S = 86_400
const SAVE_MS = 30_000

/** 도구 프로그램을 띄운다. 시험에서는 가짜로 바꾼다. */
export type Exec = (
  program: string,
  argv: string[],
  o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number },
) => Promise<{ code: number; timedOut: boolean; missing: boolean }>

const realExec: Exec = (program, argv, o) =>
  new Promise((done) => {
    // 셸을 거치지 않는다. 입출력은 부른 쪽에 그대로 잇는다.
    const child = spawn(program, argv, { cwd: o.cwd, env: o.env, stdio: 'inherit', shell: false })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, o.timeoutMs)
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      done({ code: 1, timedOut, missing: e.code === 'ENOENT' })
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      done({ code: code ?? 1, timedOut, missing: false })
    })
  })

/** 부른 세션. 서버가 이 세션으로 봇을 찾는다. */
function me(io: Io): string {
  const id = io.env.ORCA_AGENT_SESSION_ID
  if (!id) throw new CliError('도구 명령은 Pitter가 연 봇의 세션 안에서만 쓴다. 이 셸에서는 세션을 알 수 없다.')
  return id
}

function toolName(s: string): string {
  if (!ToolName.safeParse(s).success) throw new UsageError(`도구 이름이 아니다: ${s}`)
  return s
}

/** 배정받은 도구는 `이름@ID`로도 가리킨다. */
function toolRef(s: string): string {
  if (!ToolRef.safeParse(s).success) throw new UsageError(`도구 이름이 아니다: ${s}`)
  return encodeURIComponent(s)
}

const hashOf = (files: ToolFiles) => createHash('sha256').update(toolCanonical(files)).digest('hex')

/** 폴더의 글 파일을 읽는다. 링크와 글이 아닌 파일은 올리지 않는다. */
function readFolder(root: string): ToolFiles {
  const files: ToolFiles = {}
  let total = 0
  const walk = (dir: string, prefix: string) => {
    let names: string[]
    try {
      names = readdirSync(dir).sort()
    } catch (e) {
      throw new CliError(`도구 폴더를 읽을 수 없다: ${dir}(${(e as NodeJS.ErrnoException).code})`)
    }
    for (const name of names) {
      const path = join(dir, name)
      const rel = prefix + name
      const stat = lstatSync(path)
      if (stat.isSymbolicLink()) throw new CliError(`링크는 올릴 수 없다: ${rel}`)
      if (stat.isDirectory()) {
        walk(path, `${rel}/`)
        continue
      }
      if (!stat.isFile()) throw new CliError(`파일이 아니다: ${rel}`)
      total += stat.size
      if (Object.keys(files).length >= TOOL_MAX_FILES)
        throw new CliError(`파일이 ${TOOL_MAX_FILES}개를 넘는다. 도구에 필요한 파일만 폴더에 둔다.`)
      if (total > TOOL_MAX_BYTES) throw new CliError(`파일을 합쳐 ${TOOL_MAX_BYTES / 1024}KB를 넘는다.`)
      try {
        files[rel] = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
      } catch {
        throw new CliError(`UTF-8 글 파일이 아니다: ${rel}`)
      }
    }
  }
  walk(root, '')
  return files
}

/** 폴더 안의 모든 파일(상대 경로). 없으면 빈 목록. */
function listed(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string, prefix: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && !e.isSymbolicLink()) walk(join(dir, e.name), `${prefix}${e.name}/`)
      else out.push(prefix + e.name)
    }
  }
  try {
    walk(root, '')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
  return out.sort()
}

function writeFiles(root: string, files: ToolFiles): void {
  for (const [rel, body] of Object.entries(files)) {
    const path = join(root, ...rel.split('/'))
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(path, body, { mode: 0o600 })
  }
}

/** 승인된 판을 기기에 놓는다. 놓여 있는 것이 한 글자라도 다르면 지우고 다시 쓴다. */
function place(io: Io, source: CliToolSource): string {
  const root = io.env.PITTER_TOOL_CACHE || join(io.home, '.pitter', 'tools')
  const dir = join(root, source.hash)
  const paths = Object.keys(source.files).sort()
  const have = listed(dir)
  const same =
    have.length === paths.length &&
    have.every((p, i) => p === paths[i]) &&
    paths.every((p) => {
      const path = join(dir, ...p.split('/'))
      return lstatSync(path).isFile() && readFileSync(path, 'utf8') === source.files[p]
    })
  if (same) return dir
  try {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFiles(dir, source.files)
  } catch (e) {
    throw new CliError(
      `도구 파일을 놓을 수 없다(${(e as NodeJS.ErrnoException).code ?? '알 수 없는 오류'}): ${dir}. 샌드박스 안이면 권한을 올려 다시 실행한다.`,
    )
  }
  return dir
}

const line = (t: CliTool) =>
  row([
    t.ref,
    STATE[t.state],
    t.approved === null ? null : `${t.approved}판`,
    t.owner === null ? '내 도구' : `${t.owner || '주인 없음'}의 도구`,
    t.description,
  ])

const detail = (t: CliTool) =>
  fields([
    ['이름', t.ref],
    ['만든 봇', t.owner === null ? '나' : t.owner || '주인 없음'],
    ['상태', STATE[t.state]],
    ['실행되는 판', t.approved === null ? null : `${t.approved}판`],
    ['대기 중인 판', t.pending === null ? null : `${t.pending}판`],
    ['설명', t.description],
    ['사용법', t.usage],
    ...(t.reason === null ? [] : [['거절 이유', t.reason || '(적지 않음)'] as [string, string]]),
  ])

export async function tool(
  command: string | undefined,
  argv: string[],
  io: Io,
  exec: Exec = realExec,
): Promise<number> {
  switch (command) {
    case 'list': {
      const { values } = args(argv, { json }, 0)
      const r = await call(io, 'GET', `/tools${query({ me: me(io) })}`, Many)
      print(io, values.json, r, () => r.tools.map(line).join('') || '쓸 수 있는 도구가 없다.\n')
      return 0
    }
    case 'show': {
      const { values, positionals } = args(argv, { json }, 1)
      const r = await call(io, 'GET', `/tools/${toolRef(positionals[0]!)}${query({ me: me(io) })}`, One)
      print(io, values.json, r, () => detail(r.tool))
      return 0
    }
    case 'save': {
      const { values, positionals } = args(argv, { json }, 1)
      const session = me(io)
      const files = readFolder(resolve(io.cwd, positionals[0]!))
      try {
        checkToolFiles(files)
      } catch (e) {
        if (e instanceof ToolRefused) throw new CliError(e.message)
        throw e
      }
      const r = await call(io, 'POST', '/tools', CliToolSaved, { me: session, files }, SAVE_MS)
      print(io, values.json, r, () =>
        r.same
          ? `바뀐 것이 없다: ${r.tool.name} ${r.n}판(${STATE[r.tool.state]}).\n`
          : r.tool.approved === null
            ? `올림: ${r.tool.name} ${r.n}판. 사용자가 Pitter에서 승인하면 쓸 수 있다.\n`
            : `올림: ${r.tool.name} ${r.n}판(승인 대기). 승인 전까지는 ${r.tool.approved}판이 실행된다.\n`,
      )
      return 0
    }
    case 'pull': {
      const { values, positionals } = args(argv, { to: text, force: { type: 'boolean' }, json }, 1)
      const name = toolName(positionals[0]!)
      const target = resolve(io.cwd, values.to ?? name)
      if (!values.force && listed(target).length)
        throw new CliError(`폴더가 비어 있지 않다: ${target}. 덮어쓰려면 --force를 붙인다.`)
      const r = await call(io, 'GET', `/tools/${name}/source${query({ me: me(io) })}`, CliToolSource)
      if (hashOf(r.files) !== r.hash) throw new CliError('받은 파일이 서버의 해시와 다르다. 쓰지 않았다.')
      try {
        // 다른 경로의 글은 protocol의 경로 규칙으로 걸렀다. 폴더 밖을 가리키지 못한다.
        checkToolFiles(r.files)
        writeFiles(target, r.files)
      } catch (e) {
        throw new CliError(
          e instanceof ToolRefused ? e.message : `쓸 수 없다(${(e as NodeJS.ErrnoException).code}): ${target}`,
        )
      }
      print(io, values.json, { name: r.name, n: r.n, to: target, files: Object.keys(r.files).sort() }, () =>
        fields([
          ['받음', `${r.name} ${r.n}판`],
          ['폴더', target],
        ]),
      )
      return 0
    }
    case 'run': {
      const cut = argv.indexOf('--')
      const { values, positionals } = args(cut < 0 ? argv : argv.slice(0, cut), { timeout: text }, 1)
      const rest = cut < 0 ? [] : argv.slice(cut + 1)
      const name = positionals[0]!
      const ref = toolRef(name)
      const timeoutS = integer('timeout', values.timeout, TIMEOUT_DEFAULT_S, TIMEOUT_MAX_S)
      const r = await call(io, 'GET', `/tools/${ref}/run${query({ me: me(io) })}`, CliToolSource)
      // 사용자가 승인한 내용과 같은지 확인한 뒤에만 실행한다.
      if (hashOf(r.files) !== r.hash) throw new CliError('받은 파일이 승인된 해시와 다르다. 실행하지 않았다.')
      try {
        checkToolFiles(r.files)
      } catch (e) {
        throw new CliError(e instanceof ToolRefused ? e.message : String(e))
      }
      const dir = place(io, r)
      const [program, ...fixed] = r.run
      if (!program || isAbsolute(program)) throw new CliError('도구의 run이 잘못됐다.')
      // 폴더 안의 파일을 가리키는 인자는 놓인 위치의 절대 경로로 바꾼다.
      const own = fixed.map((a) => (Object.hasOwn(r.files, a) ? join(dir, ...a.split('/')) : a))
      const done = await exec(program, [...own, ...rest], {
        cwd: io.cwd,
        env: { ...io.env, PITTER_TOOL_DIR: dir, PITTER_TOOL_NAME: r.name },
        timeoutMs: timeoutS * 1000,
      })
      if (done.missing) throw new CliError(`${name}: 이 기기에 ${program} 프로그램이 없다.`)
      if (done.timedOut)
        throw new CliError(`${name}: ${timeoutS}초 안에 끝나지 않아 멈췄다. --timeout으로 늘릴 수 있다.`)
      return done.code
    }
    default:
      throw new UsageError(`모르는 도구 명령: ${command ?? '(없음)'}`)
  }
}
