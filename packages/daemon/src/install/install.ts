import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import * as z from 'zod'
import { HostClient, HostRefused } from '../host/client.js'
import { hostAddress } from '../host/process.js'
import { DAEMON_PORT } from '../protocol.js'
import { readIfExists } from '../session-log.js'
import { changeCurrent, readCurrent, rename, type Current } from './current.js'
import { askLauncher, LAUNCHER_ID, type LauncherStatus } from './launcher-status.js'
import { TASK_NAME, taskMark, taskXml } from './task-xml.js'
import { installApp, pruneApps } from './update.js'

export type Exec = (args: string[]) => Promise<string>
type Common = { root: string; dataDir: string; schtasks: Exec; log(line: string): void }

const HOST = 'bin/orca-terminal-host.exe'
const APP = 'daemon.mjs'
const REQUIRED = ['node.exe', 'launcher.mjs', APP, HOST, 'bin/conpty/conpty.dll', 'bin/conpty/OpenConsole.exe']
/** The 30 seconds the launcher waits for a new daemon, plus time to close the previous daemon and roll back. */
const READY_MS = 60_000
const STOP_MS = 30_000
/** How long and how often to keep asking for the scheduled task to start */
const RUN_MS = 30_000
const RUN_AGAIN_MS = 2000
const HOST_STOP_MS = 10_000
/** Signals that do not end us while the launcher is being replaced. Ctrl+C and closing the window are among them. */
const STAY = ['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? (['SIGBREAK'] as const) : [])] as const
/** What we create in the install folder. Only these are deleted on removal. */
export const INSTALLED = ['app', 'runtime', 'current.json', 'current.lock', LAUNCHER_ID, 'daemon.log', 'daemon.log.1']

const Manifest = z.object({ sha256: z.record(z.string(), z.string()) })
export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** The version installed now. If current.json is corrupt, uses what the running launcher reports. */
function known(root: string, on: LauncherStatus | true | undefined): Current | undefined {
  const saved = readCurrent(root)
  if (saved) {
    const { stopped: _stopped, replacing: _replacing, ...current } = saved
    return current
  }
  return on && on !== true && on.runtime && on.app ? { runtime: on.runtime, app: on.app } : undefined
}

/**
 * Starts the task and waits until the launcher answers.
 * If the task of a launcher that just ended is still finishing, IgnoreNew drops the request, so keep asking.
 */
async function run(root: string, schtasks: Exec): Promise<void> {
  for (const until = Date.now() + RUN_MS; ;) {
    const failed = await schtasks(['/Run', '/TN', TASK_NAME]).then(
      () => undefined,
      (e: Error) => e,
    )
    for (const again = Date.now() + RUN_AGAIN_MS; Date.now() < again; await sleep(100))
      if (await askLauncher(root).catch(() => true)) return
    if (Date.now() > until) throw failed ?? new Error('The scheduled task does not start the launcher')
  }
}

/** The replacement failed. Ends the new launcher and starts the previous one again. The previous version also starts at the next login. */
async function goBack(
  root: string,
  old: Current,
  opts: { hadId: boolean; schtasks: Exec; register(): Promise<void> },
): Promise<void> {
  const off = await stopLauncher(root, undefined, { replacing: Date.now() }).then(
    () => true,
    () => false,
  )
  // Going back to a launcher that does not know launcher.id. If the file stayed, we would ask under a different name and think it is off.
  if (off && !opts.hadId) await rm(join(root, LAUNCHER_ID), { force: true })
  changeCurrent(root, () => old)
  await opts.register()
  await run(root, opts.schtasks)
}

/** Installs only after verifying every file in the bundle. If it is running, switches to the new version while keeping the terminals. */
export async function install(
  opts: Common & { pack: string; hostSha256: string; userId: string; conhost: string },
): Promise<void> {
  const { root, pack, schtasks, log } = opts
  const files = readPack(pack)
  if (files[HOST] !== opts.hostSha256) throw new Error('Not installing because this is not the verified terminal host')
  const task = await findTask(root, schtasks)
  if (task === 'other') throw new Error(`Not installing because another scheduled task is named ${TASK_NAME}`)

  // One that does not answer is still running. undefined if it is off.
  const on = await askLauncher(root).catch(() => true as const)
  const old = known(root, on)
  const runtime = installRuntime(root, pack, files)
  const app = installApp(root, readFileSync(join(pack, APP)), files[APP]!)
  const changed = old && (old.app !== app || old.runtime !== runtime)
  const next = { runtime, app, ...(changed ? { previous: old.app, previousRuntime: old.runtime } : {}) }

  let ours = task === 'ours'
  const register = async (id: string) => {
    const at = join(root, 'runtime', id)
    const path = join(root, 'task.xml')
    const xml = taskXml({ ...opts, node: join(at, 'node.exe'), launcher: join(at, 'launcher.mjs') })
    writeFileSync(path, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]))
    try {
      // Use /F only when the task is ours, so that if another task appeared after the check this fails instead of overwriting it.
      await schtasks(['/Create', '/TN', TASK_NAME, '/XML', path, ...(ours ? ['/F'] : [])])
      ours = true
    } finally {
      unlinkSync(path)
    }
  }
  if (on && old && old.runtime !== runtime) {
    log('Replacing the running daemon and its launcher with the new version. Open terminals keep running')
    const hadId = existsSync(join(root, LAUNCHER_ID))
    // Stopping partway would leave the daemon off. It takes a few minutes at most, so see it through.
    const stay = () => log('Replacement in progress, so it cannot stop now. You will be told when it is done')
    for (const signal of STAY) process.on(signal, stay)
    try {
      // Replace the task before waiting for the previous launcher to end, so that the new launcher can start things again even if we are killed.
      await markStopped(root, { replacing: Date.now() })
      await register(runtime)
      await stopLauncher(root, undefined, { replacing: Date.now() })
      changeCurrent(root, () => next)
      await run(root, schtasks)
      await untilReady(root, next)
    } catch (e) {
      await goBack(root, old, { hadId, schtasks, register: () => register(old.runtime) }).catch((x: Error) =>
        log(`Could not start the previous version again. Run the install command again: ${x.message}`),
      )
      throw e
    } finally {
      for (const signal of STAY) process.off(signal, stay)
    }
  } else if (on) {
    log('Switching the running daemon to the new version. Open terminals keep running')
    changeCurrent(root, () => next)
    await untilReady(root, next)
    await register(runtime)
  } else {
    changeCurrent(root, () => next)
    await register(runtime)
    await run(root, schtasks)
    await untilReady(root, next)
  }
  // If it dies soon after starting, the launcher goes back to the previous version.
  pruneApps(root, [app, ...(old ? [old.app] : [])])
  await pruneRuntimes(root, [runtime, ...(old ? [old.runtime] : [])])
}

/** Files in the bundle and their hashes. Of folders with a space in the name, accepts only the one given as spaced. */
export function readPack(pack: string, required = REQUIRED, spaced?: string): Record<string, string> {
  const raw = readIfExists(join(pack, 'manifest.json'))
  if (!raw) throw new Error('Not an install bundle. Run it with daemon.mjs in the unpacked folder')
  const { sha256: files } = Manifest.parse(JSON.parse(raw.toString('utf8')))
  for (const name of required) if (!files[name]) throw new Error(`${name} is missing from the install bundle`)
  for (const [name, expected] of Object.entries(files)) {
    const plain = spaced && name.startsWith(`${spaced}/`) ? name.slice(spaced.length + 1) : name
    if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(plain))
      throw new Error(`Invalid file name in the install bundle: ${name}`)
    const data = readIfExists(join(pack, name))
    if (!data || sha256(data) !== expected)
      throw new Error(`${name} in the install bundle is missing or corrupt. Download it again`)
  }
  return files
}

/** Puts everything except daemon.mjs in runtime\<id>. The id comes from the content, so running files are not overwritten. */
export function installRuntime(root: string, pack: string, files: Record<string, string>): string {
  const names = Object.keys(files)
    .filter((n) => n !== APP)
    .sort()
  const id = sha256(names.map((n) => `${files[n]} ${n}\n`).join('')).slice(0, 12)
  const dir = join(root, 'runtime', id)
  const check = (at: string) => {
    for (const n of names) {
      const data = readIfExists(join(at, n))
      if (!data || sha256(data) !== files[n])
        throw new Error(`Installed ${n} is corrupt: delete the ${at} folder and install again`)
    }
  }
  if (!existsSync(dir)) {
    const temp = `${dir}.tmp`
    for (const n of names) {
      mkdirSync(dirname(join(temp, n)), { recursive: true })
      copyFileSync(join(pack, n), join(temp, n))
    }
    check(temp)
    rename(temp, dir)
  } else check(dir)
  return id
}

export async function untilReady(root: string, want: { runtime: string; app: string }): Promise<void> {
  const until = Date.now() + READY_MS
  while (Date.now() < until) {
    const now = readCurrent(root)
    if (now && (now.app !== want.app || now.runtime !== want.runtime))
      throw new Error(
        `The new version did not start, so the previous version was restored. Check ${join(root, 'daemon.log')}`,
      )
    // The launcher may be unable to answer for a moment while starting the new daemon. Keep asking until READY_MS.
    const status = await askLauncher(root).catch(() => undefined)
    if (status?.ready && status.app === want.app && status.runtime === want.runtime) return
    await sleep(200)
  }
  throw new Error(`The daemon did not start. Check ${join(root, 'daemon.log')}`)
}

export async function pruneRuntimes(root: string, keep: string[]): Promise<void> {
  for (const name of readdirSync(join(root, 'runtime'))) {
    if (keep.includes(name)) continue
    const dir = join(root, 'runtime', name)
    const trash = name.endsWith('.old') ? dir : `${dir}.old`
    try {
      // It cannot be renamed while a file inside is in use. Try renaming first so it is not left half deleted.
      if (trash !== dir) rename(dir, trash)
      await rm(trash, { recursive: true, force: true })
    } catch {
      // A running launcher or host is using it. It is deleted at the next install.
    }
  }
}

/** Not finding it by name is not enough to say it does not exist. If it exists and only the lookup failed, we would touch someone else's task or a running daemon. */
async function findTask(root: string, schtasks: Exec): Promise<'none' | 'ours' | 'other'> {
  const xml = await schtasks(['/Query', '/TN', TASK_NAME, '/XML']).catch(() => undefined)
  if (xml !== undefined)
    return xml.replaceAll('\0', '').includes(`<Source>${taskMark(root)}</Source>`) ? 'ours' : 'other'
  // The list contains the names of other tasks, so it is not logged.
  const all = await schtasks(['/Query', '/FO', 'CSV', '/NH']).catch(() => undefined)
  const mine = `"\\${TASK_NAME}"`
  if (all === undefined || all.split(/\r?\n/).some((line) => line.split(',')[0]!.toLowerCase() === mine))
    throw new Error('Could not check the scheduled tasks, so nothing was changed. Try again shortly')
  return 'none'
}

/** Number of terminals the host holds now. If the host already ended, the shells ended too. */
export function openTerminals(dataDir: string): number {
  const dir = join(dataDir, 'sessions')
  if (!existsSync(dir)) return 0
  return readdirSync(dir).filter((id) => {
    try {
      const saved = JSON.parse(readFileSync(join(dir, id, 'session.json'), 'utf8')) as {
        alive?: boolean
        hostPid: number
      }
      return saved.alive && isRunning(saved.hostPid)
    } catch {
      return false
    }
  }).length
}

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Ends the task, daemon and host and deletes the installed files. Registrations and terminal records are deleted only when data is set. */
export async function uninstall(opts: Common & { tailscale: Exec; data?: boolean; yes?: boolean }): Promise<void> {
  const { root, dataDir, schtasks, tailscale, log } = opts
  refuseSelf(root)
  const open = openTerminals(dataDir)
  if (open && !opts.yes) throw new Error(`This will end open terminals: ${open}. Add --yes to remove anyway`)

  // It is started again every minute, so delete the task first.
  const task = await findTask(root, schtasks)
  if (task === 'ours') await schtasks(['/Delete', '/TN', TASK_NAME, '/F'])
  if (task === 'other') log(`Leaving another scheduled task named ${TASK_NAME} as it is`)
  // There is no launchd to end it for us, so treat one that does not answer as still running and wait.
  await stopLauncher(root, () => askLauncher(root).catch(() => true))
  await stopHost(dataDir)
  await stopServing(tailscale).catch((e: Error) => log(`Could not check tailscale serve: ${e.message}`))

  const gone = { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }
  for (const name of INSTALLED) await rm(join(root, name), gone)
  removeRoot(root, log)
  if (opts.data) await rm(dataDir, gone)
  else log(`Registrations and terminal records were kept in ${dataDir}`)
}

/** Does not delete the folder containing the running node. */
export function refuseSelf(root: string, execPath = process.execPath): void {
  if (
    resolve(execPath)
      .toLowerCase()
      .startsWith(`${resolve(root)}${sep}`.toLowerCase())
  )
    throw new Error(
      `Installed files cannot remove themselves. Run it with ${process.platform === 'win32' ? 'node.exe' : 'runtime/node'} from the unpacked install bundle`,
    )
}

async function markStopped(root: string, extra: Partial<Current> = {}): Promise<boolean> {
  const current = known(root, await askLauncher(root).catch(() => undefined))
  if (!current) return false
  changeCurrent(root, (now) => ({ ...(now ?? current), stopped: true, replacing: undefined, ...extra }))
  return true
}

/** Tells the launcher to stop and waits until the daemon closes too. Returns right away if it is already off. */
export async function stopLauncher(
  root: string,
  isOn: () => Promise<unknown> = () => askLauncher(root),
  extra: Partial<Current> = {},
): Promise<void> {
  let marked = await markStopped(root, extra)
  for (const until = Date.now() + STOP_MS; await isOn(); await sleep(200)) {
    if (Date.now() > until) throw new Error('The daemon did not end, so the files were not deleted. Try again shortly')
    // If current.json was corrupt and the first lookup failed, repair it again once the launcher responds.
    if (!marked) marked = await markStopped(root, extra)
  }
}

/** Deletes the emptied install folder. */
export function removeRoot(root: string, log: (line: string) => void): void {
  try {
    rmdirSync(root)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
      log(`Keeping the ${root} folder because it contains other files`)
  }
}

/** Ends a host that remains after the daemon closed. Its shells end with it. */
async function stopHost(dataDir: string): Promise<void> {
  const { endpoint, tokenPath } = hostAddress(dataDir)
  const until = Date.now() + HOST_STOP_MS
  for (;;) {
    try {
      const host = await HostClient.connect({ endpoint, tokenPath, startBuffered: false, timeoutMs: 0 })
      const { pid } = host.hello
      await host.call({ op: 'shutdown' }).catch(() => undefined)
      host.destroy()
      while (isRunning(pid)) {
        if (Date.now() > until) throw new Error('The terminal host did not end, so the files were not deleted')
        await sleep(100)
      }
      return
    } catch (e) {
      if (['ENOENT', 'ECONNREFUSED'].includes((e as NodeJS.ErrnoException).code ?? '')) return
      // It refuses briefly while it still holds the connection of the daemon that just closed.
      if (!(e instanceof HostRefused) || Date.now() > until) throw e
      await sleep(100)
    }
  }
}

export async function stopServing(tailscale: Exec): Promise<void> {
  const status = JSON.parse((await tailscale(['serve', 'status', '--json'])) || '{}') as {
    TCP?: Record<string, { TCPForward?: string }>
  }
  if (status.TCP?.[DAEMON_PORT]?.TCPForward === `127.0.0.1:${DAEMON_PORT}`)
    await tailscale(['serve', `--tcp=${DAEMON_PORT}`, 'off'])
}
