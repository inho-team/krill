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

// Places the command and skills on another device (design: krill-cli-remote). Does not use rmSync or cpSync, which crash on Hangul paths on Windows.

const BUNDLE_MS = 30_000
/**
 * Files that may be in the bundle. The command body keeps the name krill.mjs.
 * Commands installed before the rename accept only this name, so if it changed, those devices could not run update.
 * No other names are used.
 */
const FILE = /^(krill\.mjs|skills\/[a-z0-9-]+\.md|stubs\/([a-z0-9-]+)\/SKILL\.md)$/
const VERSION = /^[0-9a-f]{16}$/

const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? 'unknown error'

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
    throw new CliError('The command bundle from Pitter is not valid.')
  return b
}

const stat = (path: string) =>
  lstat(path).catch((e: unknown) => {
    if (codeOf(e) === 'ENOENT') return undefined
    throw e
  })

const ours = async (file: string) => (await stat(file))?.isFile() === true && isMarked(await readFile(file, 'utf8'))

/** Where to place things, and what other people's files are already there. */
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
  // If ~/.claude/skills is a link to ~/.agents/skills, places them only once.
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
    throw new CliError(`Could not check the install location (${codeOf(e)}). Nothing was changed.`)
  }
  if (p.foreign.length > 0)
    throw new CliError(
      `Stopped because there are files that Pitter did not create. Nothing was changed: ${p.foreign.join(', ')}`,
    )
  return p
}

/** Writes the whole file next to the target and then swaps it in. If it fails midway, the previous file remains. */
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
  // The launcher being called is open, so Windows cannot swap it. It rarely changes, so it is left alone when it is the same.
  for (const [file, body] of p.bins)
    if ((await readFile(file, 'utf8').catch(() => undefined)) !== body) await put(file, body, 0o755)
  for (const { name } of p.skills) await dropOld(paths, name)
  // The new version starts being used only after everything up to here is in place.
  await put(current, b.version)
  await clean(join(paths.dir, 'versions'), [b.version, before]).catch(() => undefined)
}

/** Removes the skills from before the rename. If they stayed, agents would see two skills for the same work. Deletes only what we created. */
async function dropOld(paths: InstallPaths, name: string): Promise<void> {
  const old = name.replace(/^pitter-/, 'krill-')
  if (old === name) return
  const agents = join(paths.agents, old)
  const claude = join(paths.claude, old)
  const drop = async (dir: string) => {
    if ((await stat(dir))?.isDirectory() !== true || !(await ours(join(dir, 'SKILL.md')))) return
    await unlink(join(dir, 'SKILL.md'))
    // If there are other files the user added, the folder stays.
    await rmdir(dir).catch(() => undefined)
  }
  const linked = (await stat(claude))?.isSymbolicLink() === true
  if (linked && (await ours(join(agents, 'SKILL.md'))) && (await realpath(claude)) === (await realpath(agents)))
    await unlink(claude)
  await drop(claude)
  await drop(agents)
}

/** Deletes versions other than the current and the previous one. The previous one may still be running. */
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
  if (url?.protocol !== 'https:') throw new UsageError('--url must be an https address.')
  return url.origin
}

/** Called by the install script. Checks that there are no files of others, then registers, and only then writes files. */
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
    throw new CliError(
      `Registered, but could not install (${codeOf(e)}). Install again with a new code from the Pitter settings.`,
    )
  }
  io.out(`Installed: the pitter command and ${p.skills.length} skills.\n`)
  if (!(io.env.PATH ?? io.env.Path ?? '').split(delimiter).includes(p.paths.bin))
    io.out(`${p.paths.bin} is not in PATH. Add it to PATH so that the pitter command can be found.\n`)
  return 0
}

/** Replaces the command and skills with those in Pitter on the local Mac. */
export async function update(argv: string[], io: Io): Promise<0> {
  args(argv, {}, 0)
  const at = remote(io)
  if (!at)
    throw new CliError('The command on this computer is part of the Pitter app and changes together with the app.')
  const b = await bundle(io, at.url)
  const p = await checked(io, b)
  const renamed = !(await stat(join(p.paths.bin, 'pitter')))
  try {
    await place(io, b, p)
  } catch (e) {
    throw new CliError(`Could not switch to the new version (${codeOf(e)}). The previous version still works.`)
  }
  if (renamed) io.out('The command is now called pitter. The krill command also keeps working.\n')
  io.out(at.version === b.version && !renamed ? 'Already the latest version.\n' : 'Updated to the new version.\n')
  return 0
}
