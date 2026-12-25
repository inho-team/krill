import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { CliBundle, CliClaimed } from '@pitter/protocol'
import { args, required, text, UsageError } from './args.js'
import { CliError, remote, request } from './client.js'
import { isMarked, launchers, MARK } from './launchers.js'
import type { Io } from './run.js'

// 다른 기기에 명령과 스킬을 놓는다(설계: krill-cli-remote). Windows에서 한글 경로에 죽는 rmSync·cpSync는 쓰지 않는다.

const BUNDLE_MS = 30_000
/**
 * 묶음에 들 수 있는 파일. 명령 본문의 이름은 krill.mjs로 둔다.
 * 이름을 바꾸기 전에 설치한 명령이 이 이름만 받으므로, 바꾸면 그 기기는 update를 하지 못한다.
 * 이 밖의 이름은 쓰지 않는다.
 */
const FILE = /^(krill\.mjs|skills\/[a-z0-9-]+\.md|stubs\/([a-z0-9-]+)\/SKILL\.md)$/
const VERSION = /^[0-9a-f]{16}$/

const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? '알 수 없는 오류'

export type InstallPaths = { dir: string; connection: string; bin: string; agents: string; claude: string }

export function installPaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): InstallPaths {
  const dir =
    platform === 'win32'
      ? join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'krill', 'cli')
      : join(home, 'Library', 'Application Support', 'krill-cli')
  return {
    dir,
    connection: join(dir, 'connection.json'),
    bin: join(home, '.local', 'bin'),
    agents: join(home, '.agents', 'skills'),
    claude: join(home, '.claude', 'skills'),
  }
}

async function bundle(io: Io, url: string): Promise<CliBundle> {
  const b = await request(io, url, 'GET', '/bundle', CliBundle, undefined, BUNDLE_MS)
  const names = Object.keys(b.files)
  if (!names.includes('krill.mjs') || names.some((n) => !FILE.test(n)))
    throw new CliError('Pitter가 준 명령 묶음이 올바르지 않다.')
  return b
}

const stat = (path: string) =>
  lstat(path).catch((e: unknown) => {
    if (codeOf(e) === 'ENOENT') return undefined
    throw e
  })

const ours = async (file: string) => (await stat(file))?.isFile() === true && isMarked(await readFile(file, 'utf8'))

/** 놓을 자리와 그 자리에 있는 남의 것. */
async function plan(io: Io, b: CliBundle) {
  const paths = installPaths(io.platform, io.env, io.home)
  const bins = Object.entries(launchers(io.platform, io.runtime, paths.dir)).map(
    ([name, body]) => [join(paths.bin, name), body] as const,
  )
  const skills = Object.entries(b.files).flatMap(([file, body]) => {
    const name = FILE.exec(file)?.[2]
    return name === undefined ? [] : [{ name, body: `${body.trimEnd()}\n\n<!-- ${MARK} -->\n` }]
  })
  const foreign: string[] = []
  for (const [file] of bins) if ((await stat(file)) && !(await ours(file))) foreign.push(file)
  const skillFree = async (dir: string) => {
    const s = await stat(dir)
    if (!s) return true
    return s.isDirectory() && ((await ours(join(dir, 'SKILL.md'))) || (await readdir(dir)).length === 0)
  }
  const real = (path: string) => realpath(path).catch(() => path)
  // ~/.claude/skills가 ~/.agents/skills의 링크면 한 번만 놓는다.
  const shared = (await real(paths.agents)) === (await real(paths.claude))
  const links: string[] = []
  for (const { name } of skills) {
    const agents = join(paths.agents, name)
    if (!(await skillFree(agents))) foreign.push(agents)
    if (shared) continue
    const claude = join(paths.claude, name)
    const linked = (await stat(claude))?.isSymbolicLink() === true && (await real(claude)) === (await real(agents))
    if (linked) continue
    if (await skillFree(claude)) links.push(name)
    else foreign.push(claude)
  }
  return { paths, bins, skills, foreign, links }
}
type Plan = Awaited<ReturnType<typeof plan>>

async function checked(io: Io, b: CliBundle): Promise<Plan> {
  let p: Plan
  try {
    p = await plan(io, b)
  } catch (e) {
    throw new CliError(`설치할 자리를 확인하지 못했다(${codeOf(e)}). 아무것도 바꾸지 않았다.`)
  }
  if (p.foreign.length > 0)
    throw new CliError(`Pitter가 만들지 않은 파일이 있어 멈췄다. 아무것도 바꾸지 않았다: ${p.foreign.join(', ')}`)
  return p
}

/** 옆에 다 쓴 뒤 바꿔 끼운다. 도중에 실패해도 앞 파일이 남는다. */
async function put(path: string, body: string, mode = 0o644): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const next = `${path}.${process.pid}.tmp`
  try {
    await writeFile(next, body, { mode })
    await chmod(next, mode)
    await rename(next, path)
  } catch (e) {
    await unlink(next).catch(() => undefined)
    throw e
  }
}

async function place(io: Io, b: CliBundle, p: Plan, connection?: string): Promise<void> {
  const { paths } = p
  const current = join(paths.dir, 'current')
  const before = await readFile(current, 'utf8').catch(() => '')
  for (const [file, body] of Object.entries(b.files))
    if (!file.startsWith('stubs/')) await put(join(paths.dir, 'versions', b.version, ...file.split('/')), body)
  if (connection !== undefined) await put(paths.connection, connection, 0o600)
  for (const { name, body } of p.skills) {
    await put(join(paths.agents, name, 'SKILL.md'), body)
    if (!p.links.includes(name)) continue
    const claude = join(paths.claude, name)
    if (io.platform === 'win32' || (await stat(claude))) await put(join(claude, 'SKILL.md'), body)
    else {
      await mkdir(paths.claude, { recursive: true })
      await symlink(join(paths.agents, name), claude)
    }
  }
  // 부르고 있는 실행 파일은 열려 있어 Windows에서 바꿔 끼울 수 없다. 거의 바뀌지 않으므로 같으면 둔다.
  for (const [file, body] of p.bins)
    if ((await readFile(file, 'utf8').catch(() => undefined)) !== body) await put(file, body, 0o755)
  for (const { name } of p.skills) await dropOld(paths, name)
  // 여기까지 다 놓인 뒤에 새 버전을 쓰기 시작한다.
  await put(current, b.version)
  await clean(join(paths.dir, 'versions'), [b.version, before]).catch(() => undefined)
}

/** 이름을 바꾸기 전의 스킬을 치운다. 남아 있으면 에이전트가 같은 일을 하는 스킬 둘을 본다. 우리가 만든 것만 지운다. */
async function dropOld(paths: InstallPaths, name: string): Promise<void> {
  const old = name.replace(/^pitter-/, 'krill-')
  if (old === name) return
  const agents = join(paths.agents, old)
  const claude = join(paths.claude, old)
  const drop = async (dir: string) => {
    if ((await stat(dir))?.isDirectory() !== true || !(await ours(join(dir, 'SKILL.md')))) return
    await unlink(join(dir, 'SKILL.md'))
    // 사용자가 넣은 다른 파일이 있으면 폴더는 남는다.
    await rmdir(dir).catch(() => undefined)
  }
  const linked = (await stat(claude))?.isSymbolicLink() === true
  if (linked && (await ours(join(agents, 'SKILL.md'))) && (await realpath(claude)) === (await realpath(agents)))
    await unlink(claude)
  await drop(claude)
  await drop(agents)
}

/** 지금 것과 바로 앞 것이 아닌 버전을 지운다. 앞 것은 아직 실행 중일 수 있다. */
async function clean(versions: string, keep: string[]): Promise<void> {
  const empty = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, e.name)
      await (e.isDirectory() ? empty(path) : unlink(path))
    }
    await rmdir(dir)
  }
  for (const name of await readdir(versions))
    if (VERSION.test(name) && !keep.includes(name)) await empty(join(versions, name))
}

function secureOrigin(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (url?.protocol !== 'https:') throw new UsageError('--url은 https 주소여야 한다.')
  return url.origin
}

/** 설치 스크립트가 부른다. 남의 파일이 없는지 본 뒤에 등록하고, 그다음에 파일을 쓴다. */
export async function install(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { url: text, code: text }, 0)
  const url = secureOrigin(required('url', values.url))
  const code = required('code', values.code)
  const b = await bundle(io, url)
  const p = await checked(io, b)
  const { token } = await request(io, url, 'POST', '/claim', CliClaimed, { code })
  try {
    await place(io, b, p, `${JSON.stringify({ v: 1, url, token })}\n`)
  } catch (e) {
    throw new CliError(`등록은 됐지만 설치하지 못했다(${codeOf(e)}). Pitter 설정에서 받은 새 코드로 다시 설치한다.`)
  }
  io.out(`설치함: pitter 명령과 스킬 ${p.skills.length}개.\n`)
  if (!(io.env.PATH ?? io.env.Path ?? '').split(delimiter).includes(p.paths.bin))
    io.out(`${p.paths.bin} 이 PATH에 없다. PATH에 넣어야 pitter 명령을 찾는다.\n`)
  return 0
}

/** 맥북의 Pitter에 든 것으로 명령과 스킬을 바꾼다. */
export async function update(argv: string[], io: Io): Promise<0> {
  args(argv, {}, 0)
  const at = remote(io)
  if (!at) throw new CliError('이 컴퓨터의 명령은 Pitter 앱에 들어 있어 앱과 함께 바뀐다.')
  const b = await bundle(io, at.url)
  const p = await checked(io, b)
  const renamed = !(await stat(join(p.paths.bin, 'pitter')))
  try {
    await place(io, b, p)
  } catch (e) {
    throw new CliError(`새 버전으로 바꾸지 못했다(${codeOf(e)}). 앞 버전은 그대로 쓸 수 있다.`)
  }
  if (renamed) io.out('명령 이름이 pitter로 바뀌었다. krill 명령도 계속 쓸 수 있다.\n')
  io.out(at.version === b.version && !renamed ? '이미 최신 버전이다.\n' : '새 버전으로 바꿨다.\n')
  return 0
}
