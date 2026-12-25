import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  checkSceneFiles,
  CliSceneSaved,
  CliSceneShotResult,
  CliSceneSource,
  Scene,
  SCENE_MAX_BYTES,
  SCENE_MAX_FILES,
  SceneName,
  SceneRefused,
  SceneSpot,
  type SceneFiles,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, flat, json, text, UsageError } from './args.js'
import { call, CliError } from './client.js'
import { fields, print, query, row } from './lookup.js'
import type { Io } from './run.js'

const Many = z.object({ scenes: z.array(Scene) })
const SAVE_MS = 60_000
/** 앞의 찍기를 기다리는 시간까지 본다. */
const SHOT_MS = 150_000

function named(s: string): string {
  if (!SceneName.safeParse(s).success) throw new UsageError(`장면 이름이 아니다: ${s}`)
  return s
}

function version(s: string | undefined): number | undefined {
  if (s === undefined) return undefined
  if (!/^[1-9]\d{0,8}$/.test(s)) throw new UsageError(`판 번호가 아니다: ${s}`)
  return Number(s)
}

function spot(s: string | undefined): SceneSpot | undefined {
  if (s === undefined) return undefined
  const parts = s.split(',').map((v) => v.trim())
  const [x, zed, heading, height, pitch] = parts.map(Number)
  const r = SceneSpot.safeParse({
    x,
    z: zed,
    heading,
    ...(parts.length > 3 ? { height } : {}),
    ...(parts.length > 4 ? { pitch } : {}),
  })
  if (!r.success || parts.length > 5 || parts.includes(''))
    throw new UsageError('--view는 x,z,방향[,높이[,위아래 각도]]다. 예: 470,-160,270')
  return r.data
}

/** 장면을 지키는 규칙 위반은 이유만 보여 준다. */
function checked<T>(fn: () => T): T {
  try {
    return fn()
  } catch (e) {
    if (e instanceof SceneRefused) throw new CliError(e.message)
    throw e
  }
}

/** 폴더의 파일을 읽는다. 링크는 올리지 않고, 점으로 시작하는 파일(.DS_Store)은 건너뛴다. */
function readFolder(root: string): SceneFiles {
  const files: SceneFiles = {}
  let total = 0
  const walk = (dir: string, prefix: string) => {
    let names: string[]
    try {
      names = readdirSync(dir).sort()
    } catch (e) {
      throw new CliError(`장면 폴더를 읽을 수 없다: ${dir}(${(e as NodeJS.ErrnoException).code})`)
    }
    for (const name of names) {
      if (name.startsWith('.')) continue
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
      if (Object.keys(files).length >= SCENE_MAX_FILES)
        throw new CliError(`파일이 ${SCENE_MAX_FILES}개를 넘는다. 장면에 필요한 파일만 폴더에 둔다.`)
      if (total > SCENE_MAX_BYTES) throw new CliError(`파일을 합쳐 ${SCENE_MAX_BYTES / 1024 / 1024}MB를 넘는다.`)
      files[rel] = readFileSync(path).toString('base64')
    }
  }
  walk(root, '')
  return files
}

async function save(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const files = readFolder(resolve(io.cwd, positionals[0]!))
  checked(() => checkSceneFiles(files))
  const r = await call(io, 'POST', '/scenes', CliSceneSaved, { files }, SAVE_MS)
  const { name } = r.scene
  print(io, values.json, r, () =>
    r.same
      ? `바뀐 것이 없다: ${name} ${r.n}판.\n`
      : `올림: ${name} ${r.n}판. pitter scene shot ${name} 으로 화면과 오류를 확인한다.\n`,
  )
  return 0
}

/** 오류 없이 첫 화면이 나왔을 때만 0. */
async function shot(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { view: text, out: text, version: text, json }, 1)
  const name = named(positionals[0]!)
  const n = version(values.version)
  const view = spot(values.view)
  const body = { ...(n === undefined ? {} : { n }), ...(view ? { view } : {}) }
  const r = await call(io, 'POST', `/scenes/${name}/shot`, CliSceneShotResult, body, SHOT_MS)
  const path = values.out
    ? resolve(io.cwd, values.out)
    : join(mkdtempSync(join(tmpdir(), 'pitter-scene-')), `${name}.png`)
  try {
    writeFileSync(path, Buffer.from(r.png, 'base64'))
  } catch (e) {
    throw new CliError(`그림을 쓸 수 없다(${(e as NodeJS.ErrnoException).code}): ${path}`)
  }
  const { png: _, ...rest } = r
  print(
    io,
    values.json,
    { ...rest, path },
    () =>
      fields([
        ['그림', path],
        ['판', String(r.n)],
        ['초당 화면', r.fps === null ? null : r.fps.toFixed(0)],
      ]) + (r.error ? `! ${flat(r.error)}\n` : ''),
  )
  return r.ready && !r.error ? 0 : 1
}

async function pull(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { to: text, version: text, json }, 1)
  const name = named(positionals[0]!)
  const n = version(values.version)
  const target = resolve(io.cwd, values.to ?? name)
  let have: string[] = []
  try {
    have = readdirSync(target)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new CliError(`폴더가 아니다: ${target}`)
  }
  if (have.length) throw new CliError(`폴더가 비어 있지 않다: ${target}. --to로 새 폴더를 정한다.`)
  const r = await call(io, 'GET', `/scenes/${name}/files${query({ n: n?.toString() })}`, CliSceneSource)
  // 경로 규칙을 다시 확인한다. 폴더 밖에 쓰지 않는다.
  checked(() => checkSceneFiles(r.files))
  try {
    for (const [rel, body] of Object.entries(r.files)) {
      const path = join(target, ...rel.split('/'))
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, Buffer.from(body, 'base64'))
    }
  } catch (e) {
    throw new CliError(`쓸 수 없다(${(e as NodeJS.ErrnoException).code}): ${target}`)
  }
  print(io, values.json, { name: r.name, n: r.n, to: target, files: Object.keys(r.files).sort() }, () =>
    fields([
      ['받음', `${r.name} ${r.n}판`],
      ['폴더', target],
    ]),
  )
  return 0
}

async function list(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', '/scenes', Many)
  print(
    io,
    values.json,
    r,
    () =>
      r.scenes
        .map((s) => {
          const v = s.versions.at(-1)!
          return row([s.name, `${v.n}판`, flat(v.title)])
        })
        .join('') || '장면이 없다.\n',
  )
  return 0
}

const COMMANDS = new Map(Object.entries({ save, shot, pull, list }))

/** 3D 장면 명령. 올린 장면은 Pitter의 3D 탭에 뜬다. */
export async function scene(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const run = COMMANDS.get(command ?? '')
  if (!run) throw new UsageError(`모르는 장면 명령: ${command ?? '(없음)'}`)
  return run(argv, io)
}
