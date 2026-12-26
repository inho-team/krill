import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readIfExists } from '../session-log.js'
import {
  agentState,
  launchDomain,
  launchTarget,
  macLauncher,
  RESET_COMMANDS,
  resetPermissions,
  SCREEN_LABEL,
  SCREEN_PERMISSION_PLACE,
  type Exec,
} from '../screen-module/launcher-mac.js'
import { readCurrent, rename, writeCurrent } from './current.js'
import {
  INSTALLED,
  installRuntime,
  pruneRuntimes,
  readPack,
  refuseSelf,
  removeRoot,
  sha256,
  stopLauncher,
  stopServing,
  untilReady,
} from './install.js'
import { askLauncher } from './launcher-status.js'
import { escapeXml } from './task-xml.js'
import { installApp, pruneApps } from './update.js'

type Log = (line: string) => void

const DAEMON_LABEL = 'dev.krill.daemon'
const LABELS = [SCREEN_LABEL, DAEMON_LABEL]
const BUNDLE = 'krill Screen.app'
const INFO = 'Contents/Info.plist'
const EXE = 'Contents/MacOS/krill-screen'
const APP = 'daemon.mjs'
/** Why the screen app ended. If it grows too large, it is emptied when the app starts. */
const SCREEN_LOG = 'screen.log'
const STAGED = 'screen.new'
const RETIRED = 'screen.old'
const REQUIRED = [APP, 'runtime/node', 'runtime/launcher.mjs', `${BUNDLE}/${INFO}`, `${BUNDLE}/${EXE}`]
/** Longer than the time launchd waits between asking it to end and killing it. */
const UNLOAD_MS = 30_000
const LOAD_MS = 10_000
const RETRY_MS = 200

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** The `krill` folder is shared with the desktop app. Installed files go only in root; registrations and settings only in dataDir. */
function places(home: string) {
  const base = join(home, 'Library/Application Support/krill')
  return {
    root: join(base, 'daemon'),
    dataDir: join(base, 'daemon-data'),
    app: join(home, 'Applications', BUNDLE),
    plist: (label: string) => join(home, 'Library/LaunchAgents', `${label}.plist`),
    /** The new app before it is put in place, and the app moved out of the way. Inside our own folder, so partly written leftovers can simply be deleted. */
    staged: join(base, 'daemon', STAGED),
    retired: join(base, 'daemon', RETIRED),
  }
}

/** Contents of the two plists loaded into launchd. runtime is the id of the installed runtime. */
export function agentPlists(p: { home: string; runtime: string }): { daemon: string; screen: string } {
  const { root, dataDir, app } = places(p.home)
  const at = join(root, 'runtime', p.runtime)
  return {
    // A launcher that ended because of stopped (exit code 0) is not started again.
    daemon: plist(
      DAEMON_LABEL,
      [join(at, 'node'), join(at, 'launcher.mjs'), root, '--no-terminals'],
      `  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
  <key>Umask</key>
  <integer>${0o77}</integer>`,
    ),
    // Starts only when the daemon calls for it. It is restarted right away to check permissions again, so the default 10-second interval is shortened.
    screen: plist(
      SCREEN_LABEL,
      [join(app, EXE), '--dir', dataDir],
      `  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(join(root, SCREEN_LOG))}</string>
  <key>ThrottleInterval</key>
  <integer>1</integer>`,
    ),
  }
}

const plist = (label: string, args: string[], rest: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${escapeXml(a)}</string>`).join('\n')}
  </array>
${rest}
</dict>
</plist>
`

/**
 * Installs only after verifying every file in the bundle. If only the daemon file changed, the running launcher takes over;
 * if anything else changed, stops the daemon, replaces the files and loads them into launchd again.
 */
export async function installMac(o: {
  from: string
  home: string
  exec: Exec
  log?: Log
}): Promise<{ appChanged: boolean }> {
  const { from, home, exec, log = console.log } = o
  const at = places(home)
  const { root, dataDir } = at
  const files = readPack(from, REQUIRED, BUNDLE)
  const foreign = [...LABELS.map(at.plist), at.app].find((path) => existsSync(path) && !isOurs(path))
  if (foreign) throw new Error(`Not installing because this was not created by Pitter: ${foreign}`)

  for (const dir of [root, dataDir]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
  }
  await clearBundles(at)
  const old = readCurrent(root)
  const runtime = installRuntime(root, join(from, 'runtime'), under(files, 'runtime/'))
  const app = installApp(root, readFileSync(join(from, APP)), files[APP]!)
  const now = { runtime, app, ...(old && old.app !== app ? { previous: old.app } : {}) }

  const installed = readIfExists(join(at.app, EXE))
  // Changing even one byte loses the permissions. If it is the same, leave it alone.
  const appChanged = !installed || sha256(installed) !== files[`${BUNDLE}/${EXE}`]
  if (appChanged) stageBundle(join(from, BUNDLE), at.staged, under(files, `${BUNDLE}/`))

  const { daemon, screen } = agentPlists({ home, runtime })
  const plists: Record<string, string> = { [DAEMON_LABEL]: daemon, [SCREEN_LABEL]: screen }
  if (!appChanged && !old?.stopped && (await isLive(root, exec, at.plist, plists))) writeCurrent(root, now)
  else {
    try {
      await stopAgents({ root, exec, log, unloadMs: UNLOAD_MS }, LABELS)
      if (appChanged) {
        const reset = async () => {
          if (!(await resetPermissions(exec, log)))
            log(`If the screen does not appear even after allowing krill Screen, clear the permissions yourself with the commands below
${RESET_COMMANDS}`)
        }
        // Clear before replacing. If interrupted in between, the next install sees that the app differs and clears again.
        if (installed) await reset()
        swapBundle(at)
        // A removed app may have left records. macOS finds the app by bundle ID, so on a first install do this after putting the app in place.
        if (!installed) await reset()
        if (installed)
          log(`The screen app changed, so its permissions must be allowed again. If the screen was on, run screen off, wait a few seconds, then run screen on to bring up the permission prompt
Where to allow: System Settings > Privacy & Security > ${SCREEN_PERMISSION_PLACE}, Accessibility`)
      }
      for (const label of LABELS) writePlist(at.plist(label), plists[label]!)
      writeCurrent(root, now)
      for (const label of LABELS) await load(exec, label, at.plist(label))
    } catch (e) {
      throw new Error(
        `The installation did not finish and the daemon may be off. Fix the problem and install again: ${(e as Error).message}`,
        {
          cause: e,
        },
      )
    }
  }
  await untilReady(root, { runtime, app })
  await clearBundles(at)
  pruneApps(root, [app, ...(old ? [old.app] : [])])
  await pruneRuntimes(root, [runtime, ...(old ? [old.runtime] : [])])
  return { appChanged }
}

/** Ends the daemon and deletes only the installed files. First reports what will be unloaded and deleted. Registrations and the on/off state are kept. */
export async function uninstallMac(o: { home: string; exec: Exec; log?: Log; unloadMs?: number }): Promise<void> {
  const { home, exec, log = console.log, unloadMs = UNLOAD_MS } = o
  const at = places(home)
  const { root, dataDir } = at
  refuseSelf(root)
  const ours = (path: string) => {
    if (!existsSync(path) || isOurs(path)) return true
    log(`Leaving this as it is because Pitter did not create it: ${path}`)
    return false
  }
  const labels = LABELS.filter((label) => ours(at.plist(label)))
  // A launcher that was killed leaves its socket file.
  const inRoot = [...INSTALLED, 'l.sock', SCREEN_LOG, STAGED, RETIRED].map((name) => join(root, name))
  const removeApp = ours(at.app)
  const targets = [...labels.map(at.plist), ...(removeApp ? [at.app] : []), ...inRoot]
  for (const label of labels) if (await isLoaded(exec, label)) log(`Unloading: ${label}`)
  for (const path of targets) if (existsSync(path)) log(`Deleting: ${path}`)
  if (removeApp) log('Deleting: permission records of krill Screen')

  await stopAgents({ root, exec, log, unloadMs }, labels)
  // macOS finds the app by bundle ID, so do this before deleting the app.
  if (removeApp && !(await resetPermissions(exec, log)))
    log(`Permission records of krill Screen may remain. Clear them in System Settings or run the commands below
${RESET_COMMANDS}`)
  await stopServing((args) => {
    if (args.at(-1) === 'off') log(`Deleting: tailscale ${args.join(' ')}`)
    return exec('tailscale', args)
  }).catch((e: Error) => log(`Could not check tailscale serve: ${e.message}`))

  if (removeApp && existsSync(at.app)) {
    // Move it away first, so that stopping partway through the deletion does not leave half an app in its place.
    await clearBundles(at)
    mkdirSync(root, { recursive: true, mode: 0o700 })
    rename(at.app, at.retired)
  }
  for (const path of [...labels.map(at.plist), ...inRoot]) await rm(path, { recursive: true, force: true })
  removeRoot(root, log)
  log(`Registrations and screen settings were kept in ${dataDir}`)
}

/** Picks only the files that start with prefix and strips the prefix. */
const under = (files: Record<string, string>, prefix: string) =>
  Object.fromEntries(
    Object.entries(files)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, hash]) => [name.slice(prefix.length), hash]),
  )

/** Checks by the name written inside whether the plist or app is one we made. */
function isOurs(path: string): boolean {
  const agent = LABELS.find((label) => path.endsWith(`/${label}.plist`))
  const text = readIfExists(agent ? path : join(path, INFO))?.toString('utf8') ?? ''
  const name = new RegExp(`<key>${agent ? 'Label' : 'CFBundleIdentifier'}</key>\\s*<string>([^<]*)</string>`).exec(text)
  return name?.[1] === (agent ?? SCREEN_LABEL)
}

// ── launchd ──

/** Checks whether the launcher running now can take over as it is. */
async function isLive(
  root: string,
  exec: Exec,
  at: (label: string) => string,
  plists: Record<string, string>,
): Promise<boolean> {
  for (const label of LABELS) {
    if (readIfExists(at(label))?.toString('utf8') !== plists[label]) return false
    if ((await agentState(exec, label)) === 'none') return false
  }
  // A launcher that does not answer cannot take over.
  return (await askLauncher(root).catch(() => undefined)) !== undefined
}

type Stopping = { root: string; exec: Exec; log: Log; unloadMs: number }

/** Lets the daemon and the screen app end on their own, then unloads them from launchd. If they do not end on their own, launchd ends them. */
async function stopAgents(o: Stopping, labels: string[]): Promise<void> {
  const { root, exec, log } = o
  const gently = (stopping: Promise<void>) =>
    stopping.catch((e: Error) => log(`It did not end on its own, so launchd will end it: ${e.message}`))
  const ownDaemon = labels.includes(DAEMON_LABEL)
  // If current.json is missing or corrupt there is no way to tell it, so launchd ends it.
  if (readCurrent(root)) await (ownDaemon ? gently(stopLauncher(root)) : stopLauncher(root))
  if (ownDaemon) await unload(o, DAEMON_LABEL)
  if (!labels.includes(SCREEN_LABEL)) return
  await gently(macLauncher(exec).stop())
  await unload(o, SCREEN_LABEL)
}

/** If it cannot be checked, assume it is still there. */
const isLoaded = async (exec: Exec, label: string) => (await agentState(exec, label).catch(() => 'running')) !== 'none'

/** Waits until the unloaded item disappears from the list. Nothing to do if it was never loaded. */
async function unload({ exec, unloadMs }: Stopping, label: string): Promise<void> {
  if (!(await isLoaded(exec, label))) return
  // This can report failure while it is still unloading. Judge the result by its state.
  const failed = await exec('launchctl', ['bootout', launchTarget(label)]).then(
    () => undefined,
    (e: Error) => e,
  )
  for (const until = Date.now() + unloadMs; await isLoaded(exec, label); await sleep(RETRY_MS))
    if (Date.now() > until) throw failed ?? new Error(`Could not unload ${label} from launchd`)
}

/** Right after unloading, loading sometimes fails for a moment, so retry. */
async function load(exec: Exec, label: string, path: string): Promise<void> {
  for (const until = Date.now() + LOAD_MS; ; await sleep(RETRY_MS)) {
    try {
      await exec('launchctl', ['bootstrap', launchDomain(), path])
      return
    } catch (e) {
      if ((await agentState(exec, label)) !== 'none') return
      if (Date.now() > until) throw e
    }
  }
}

/** Leaves no partly written file. launchd does not accept a plist that others can modify. */
function writePlist(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.tmp`, text)
  chmodSync(`${path}.tmp`, 0o644)
  rename(`${path}.tmp`, path)
}

// ── App bundle ──

type Places = ReturnType<typeof places>

/** Copies the new app into our folder and verifies it before stopping the daemon. */
function stageBundle(from: string, to: string, files: Record<string, string>): void {
  for (const [name, expected] of Object.entries(files)) {
    const path = join(to, name)
    mkdirSync(dirname(path), { recursive: true })
    copyFileSync(join(from, name), path)
    if (sha256(readFileSync(path)) !== expected) throw new Error(`Could not write ${name} of the screen app correctly`)
  }
}

/** Puts it in place just by renaming. If the new app cannot be put in place, restores the previous one. */
function swapBundle({ app, staged, retired }: Places): void {
  mkdirSync(dirname(app), { recursive: true })
  const replacing = existsSync(app)
  if (replacing) rename(app, retired)
  try {
    rename(staged, app)
  } catch (e) {
    if (replacing) rename(retired, app)
    throw e
  }
}

async function clearBundles({ staged, retired }: Places): Promise<void> {
  for (const path of [staged, retired]) await rm(path, { recursive: true, force: true })
}
