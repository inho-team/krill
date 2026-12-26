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
/** Includes the time spent waiting for an earlier shot. */
const SHOT_MS = 150_000

function named(s: string): string {
  if (!SceneName.safeParse(s).success) throw new UsageError(`Not a scene name: ${s}`)
  return s
}

function version(s: string | undefined): number | undefined {
  if (s === undefined) return undefined
  if (!/^[1-9]\d{0,8}$/.test(s)) throw new UsageError(`Not a version number: ${s}`)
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
    throw new UsageError('--view is x,z,direction[,height[,vertical angle]]. Example: 470,-160,270')
  return r.data
}

/** For violations of the rules that protect scenes, shows only the reason. */
function checked<T>(fn: () => T): T {
  try {
    return fn()
  } catch (e) {
    if (e instanceof SceneRefused) throw new CliError(e.message)
    throw e
  }
}

/** Reads the files in the folder. Links are not uploaded, and files starting with a dot (.DS_Store) are skipped. */
function readFolder(root: string): SceneFiles {
  const files: SceneFiles = {}
  let total = 0
  const walk = (dir: string, prefix: string) => {
    let names: string[]
    try {
      names = readdirSync(dir).sort()
    } catch (e) {
      throw new CliError(`Cannot read the scene folder: ${dir} (${(e as NodeJS.ErrnoException).code})`)
    }
    for (const name of names) {
      if (name.startsWith('.')) continue
      const path = join(dir, name)
      const rel = prefix + name
      const stat = lstatSync(path)
      if (stat.isSymbolicLink()) throw new CliError(`Links cannot be uploaded: ${rel}`)
      if (stat.isDirectory()) {
        walk(path, `${rel}/`)
        continue
      }
      if (!stat.isFile()) throw new CliError(`Not a file: ${rel}`)
      total += stat.size
      if (Object.keys(files).length >= SCENE_MAX_FILES)
        throw new CliError(`More than ${SCENE_MAX_FILES} files. Keep only the files the scene needs in the folder.`)
      if (total > SCENE_MAX_BYTES)
        throw new CliError(`The files add up to more than ${SCENE_MAX_BYTES / 1024 / 1024}MB.`)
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
      ? `Nothing changed: ${name} version ${r.n}.\n`
      : `Uploaded: ${name} version ${r.n}. Check the picture and errors with pitter scene shot ${name}.\n`,
  )
  return 0
}

/** 0 only when the first frame appeared without errors. */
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
    throw new CliError(`Cannot write the image (${(e as NodeJS.ErrnoException).code}): ${path}`)
  }
  const { png: _, ...rest } = r
  print(
    io,
    values.json,
    { ...rest, path },
    () =>
      fields([
        ['Image', path],
        ['Version', String(r.n)],
        ['Frames per second', r.fps === null ? null : r.fps.toFixed(0)],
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
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new CliError(`Not a folder: ${target}`)
  }
  if (have.length) throw new CliError(`The folder is not empty: ${target}. Choose a new folder with --to.`)
  const r = await call(io, 'GET', `/scenes/${name}/files${query({ n: n?.toString() })}`, CliSceneSource)
  // Checks the path rules again. Does not write outside the folder.
  checked(() => checkSceneFiles(r.files))
  try {
    for (const [rel, body] of Object.entries(r.files)) {
      const path = join(target, ...rel.split('/'))
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, Buffer.from(body, 'base64'))
    }
  } catch (e) {
    throw new CliError(`Cannot write (${(e as NodeJS.ErrnoException).code}): ${target}`)
  }
  print(io, values.json, { name: r.name, n: r.n, to: target, files: Object.keys(r.files).sort() }, () =>
    fields([
      ['Received', `${r.name} version ${r.n}`],
      ['Folder', target],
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
          return row([s.name, `version ${v.n}`, flat(v.title)])
        })
        .join('') || 'No scenes.\n',
  )
  return 0
}

const COMMANDS = new Map(Object.entries({ save, shot, pull, list }))

/** 3D scene commands. Uploaded scenes appear in the 3D tab of Pitter. */
export async function scene(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const run = COMMANDS.get(command ?? '')
  if (!run) throw new UsageError(`Unknown scene command: ${command ?? '(none)'}`)
  return run(argv, io)
}
