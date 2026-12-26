import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Clients } from './clients.js'
import { startDaemon } from './daemon.js'
import { readCurrent } from './install/current.js'
import { HOST_SHA256 } from './install/host-sha256.js'
import { install, openTerminals, uninstall, type Exec } from './install/install.js'
import { askLauncher } from './install/launcher-status.js'
import { installMac, uninstallMac } from './install/mac.js'
import { buildOf, DAEMON_PORT, encodeCode } from './protocol.js'
import {
  macLauncher,
  RESET_COMMANDS,
  SCREEN_PERMISSION,
  SCREEN_PERMISSION_PLACE,
  type Exec as RunFile,
} from './screen-module/launcher-mac.js'
import { ScreenSetting } from './screen-module/setting.js'

const win = process.platform === 'win32'
const mac = process.platform === 'darwin'
const USAGE = `Usage: daemon.mjs <command> [--dir <data folder>]
  serve           Handle terminals and accept Pitter connections [--binary] [--conpty] [--port] [--no-tailscale] [--no-terminals]
  pair            Print a one-time code to paste into Pitter (10 minutes) [--address] [--port]
  clients         List registered Pitters
  revoke <id>     Revoke a registration and close its connection
  screen <on|off|status>  Turn screen viewing on or off, or show its status
  install         Run from the unpacked install bundle. Sets up start at login and starts right away
  uninstall       Stop and remove the daemon [--yes also ends open terminals] [--data also deletes registrations and records (Windows)]
  status          Show whether it is running and which version`

/** Puts only the name in errors. The arguments contain the user folder. */
const program =
  (file: string, name: string, env?: NodeJS.ProcessEnv): Exec =>
  (args) =>
    new Promise((ok, fail) =>
      execFile(file, args, { timeout: 15_000, windowsHide: true, ...(env ? { env } : {}) }, (e, stdout, stderr) =>
        e
          ? fail(Object.assign(new Error(`${name} ${args[0]}: ${stderr.trim() || e.message}`), { code: e.code }))
          : ok(stdout),
      ),
    )

/** On a Mac, uses the one inside the app even if the command was not installed separately. */
export function tailscaleCli(platform: NodeJS.Platform = process.platform, exists = existsSync): string {
  if (platform === 'win32') return join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe')
  const bundled = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
  return platform === 'darwin' && exists(bundled) ? bundled : 'tailscale'
}
// The app and the command are one executable. Tells it to run as the command, not the app, even when called from launchd.
const tailscale = program(tailscaleCli(), 'tailscale', mac ? { ...process.env, TAILSCALE_BE_CLI: '1' } : undefined)
const runFile: RunFile = (file, args) => (file === 'tailscale' ? tailscale(args) : program(file, file)(args))

/** A person has to fix this. Retrying gives the same result. */
class PortTaken extends Error {}
const SERVE_RETRY_MS = [5000, 15_000, 60_000]

/** Exposes the same port, only on the tailnet. Other existing entries are left unchanged. */
export async function tailscaleServe(port: number, exec: Exec = tailscale): Promise<void> {
  const target = `127.0.0.1:${port}`
  const status = JSON.parse((await exec(['serve', 'status', '--json'])) || '{}') as {
    TCP?: Record<string, { TCPForward?: string }>
  }
  const now = status.TCP?.[port]
  if (now?.TCPForward === target) return
  if (now) throw new PortTaken(`tailscale serve port ${port} is already in use for something else`)
  await exec(['serve', '--bg', `--tcp=${port}`, `tcp://${target}`])
}

export function screenCommand(
  setting: ScreenSetting,
  action: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string {
  switch (action) {
    case 'on':
      if (platform !== 'darwin')
        throw new Error('This device does not support screen viewing yet. It works only on macOS')
      setting.set(true)
      return `Screen turned on. If a permission prompt appears on this computer, allow it
While it is on, anyone who gets into Pitter can use this computer as if sitting in front of it`
    case 'off':
      setting.set(false)
      return 'Screen turned off. Open views will close shortly'
    case 'status': {
      const on = `Screen: ${setting.get() ? 'on' : 'off'}`
      const permission = setting.permission()
      if (!permission)
        return `${on}\nPermissions: not checked yet. They are checked when the screen is turned on or opened`
      const line = (name: string, allowed: boolean, where = name) =>
        `${name}: ${allowed ? 'allowed' : `not allowed. Allow krill Screen on this computer in System Settings > Privacy & Security > ${where}`}`
      return [
        on,
        line(SCREEN_PERMISSION, permission.screen, SCREEN_PERMISSION_PLACE),
        line('Accessibility', permission.input),
        'Permissions are as of the last time the screen app started. After allowing them, open the screen again to update',
        ...(permission.screen && permission.input
          ? []
          : [
              `If krill Screen is not in the settings, run screen off, wait a few seconds, then run screen on to bring up the permission prompt
If it is on there but still shows as not allowed, that is an old record. Clear it with the commands below, then turn the screen off and on again
${RESET_COMMANDS}`,
            ]),
      ].join('\n')
    }
    default:
      throw new Error(USAGE)
  }
}

/** Right after login Tailscale comes up later than the daemon, so retry until it works. */
export async function keepServing(
  port: number,
  log: (line: string) => void,
  exec: Exec = tailscale,
  retryMs = SERVE_RETRY_MS,
): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await tailscaleServe(port, exec)
      if (i > 0) log('Exposed on the tailnet')
      return
    } catch (e) {
      if (i === 0) log(`Could not expose on the tailnet, so only this computer can connect: ${(e as Error).message}`)
      if (e instanceof PortTaken) return
      await new Promise((r) => setTimeout(r, retryMs[Math.min(i, retryMs.length - 1)]))
    }
  }
}

/** Longer than the 5 seconds spent waiting for the host's reply, shorter than the 10 seconds before the launcher kills it. */
const CLOSE_MS = 9000

export async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      binary: { type: 'string' },
      conpty: { type: 'string' },
      port: { type: 'string' },
      address: { type: 'string' },
      'no-tailscale': { type: 'boolean' },
      'no-terminals': { type: 'boolean' },
      yes: { type: 'boolean' },
      data: { type: 'boolean' },
    },
  })
  const here = dirname(fileURLToPath(import.meta.url))
  const base = join(
    process.env.LOCALAPPDATA ?? join(homedir(), mac ? 'Library/Application Support' : '.local/share'),
    'krill',
  )
  const dir = values.dir ?? join(base, 'daemon-data')
  const port = values.port === undefined ? DAEMON_PORT : Number(values.port)
  const [command, id] = positionals
  if (command === 'install' || command === 'uninstall' || command === 'status')
    return await manage(command, here, base, values)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const clients = new Clients(dir)

  switch (command) {
    case 'serve': {
      const conptyDllPath = values.conpty ?? (win ? join(here, 'bin', 'conpty', 'conpty.dll') : undefined)
      const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`)
      const build = buildOf(readFileSync(fileURLToPath(import.meta.url)))
      let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined
      const stop = () => {
        // If the launcher was killed, nothing else can end us. If we do not close, exit on our own.
        setTimeout(() => process.exit(1), CLOSE_MS)
        void Promise.resolve(daemon?.close()).then(() => process.exit(0))
      }
      for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, stop)
      if (process.send) {
        // Started by the launcher. If the launcher goes away there is nowhere to send logs, so close on our own.
        process.on('message', (m) => (m as { type?: unknown } | null)?.type === 'stop' && stop())
        process.once('disconnect', stop)
        for (const s of [process.stdout, process.stderr]) s.on('error', () => undefined)
      }
      daemon = await startDaemon({
        dir,
        // When handling only the screen, the terminal host is not started.
        ...(values['no-terminals']
          ? {}
          : { binary: values.binary ?? join(here, 'bin', win ? 'orca-terminal-host.exe' : 'orca-terminal-host') }),
        ...(conptyDllPath ? { conptyDllPath } : {}),
        ...(mac && values['no-terminals'] ? { screen: macLauncher(runFile) } : {}),
        port,
        log,
        // The launcher starts <install folder>\\app\\<version>\\daemon.mjs.
        ...(process.send
          ? { install: { root: dirname(dirname(here)), app: basename(here), ...(build ? { build } : {}) } }
          : {}),
      })
      log(`Accepting connections on 127.0.0.1:${daemon.port}`)
      process.send?.({ type: 'ready' })
      if (!values['no-tailscale']) await keepServing(daemon.port, log)
      return
    }
    case 'pair': {
      const address = values.address ?? (await tailscale(['ip', '-4'])).trim().split(/\s+/)[0]!
      return console.log(encodeCode({ address, port, secret: clients.createCode() }))
    }
    case 'clients':
      for (const c of clients.list()) console.log(`${c.id}  ${c.createdAt}`)
      return
    case 'revoke':
      if (!id || !clients.revoke(id)) throw new Error('That id is not registered. Check with the clients command')
      return console.log('Revoked')
    case 'screen':
      return console.log(screenCommand(new ScreenSetting(dir), positionals[1]))
    default:
      throw new Error(USAGE)
  }
}

/** Manages the installed daemon. The data folder is always at the default location. */
async function manage(
  command: 'install' | 'uninstall' | 'status',
  here: string,
  base: string,
  flags: { yes?: boolean; data?: boolean },
): Promise<void> {
  const root = join(base, 'daemon')
  const dataDir = join(base, 'daemon-data')
  if (command === 'status') {
    const launcher = await askLauncher(root)
    console.log(launcher ? (launcher.ready ? 'Running' : 'Starting, or failing to start') : 'Not running')
    const current = readCurrent(root)
    const broken = !current && existsSync(join(root, 'current.json'))
    const missing = broken ? 'The install information is corrupt. Run the install command again' : 'Not installed'
    console.log(current ? `Version ${current.app} (runtime ${current.runtime})` : missing)
    return console.log(`Open terminals: ${openTerminals(dataDir)}`)
  }
  if (mac) return await manageMac(command, here, flags)
  if (!win) throw new Error('Installing works only on Windows and macOS')
  const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const common = {
    root,
    dataDir,
    schtasks: program(join(system32, 'schtasks.exe'), 'schtasks'),
    log: (line: string) => console.log(line),
  }
  if (command === 'uninstall') {
    await uninstall({ ...common, ...flags, tailscale })
    return console.log('Removed')
  }
  const { USERDOMAIN, USERNAME } = process.env
  if (!USERDOMAIN || !USERNAME) throw new Error('Could not determine the logged-in user')
  await install({
    ...common,
    pack: here,
    hostSha256: HOST_SHA256,
    userId: `${USERDOMAIN}\\${USERNAME}`,
    conhost: join(system32, 'conhost.exe'),
  })
  console.log(`Installed and running. It starts by itself at every login.
If this is the first time, make a pairing code with the command below and paste it into Pitter under Settings > Daemons · remote.
  .\\node.exe daemon.mjs pair`)
}

/** The daemon on a Mac handles only the screen, not terminals. It is turned on and off in Pitter's settings. */
export const MAC_INSTALLED = `Installed and running. It starts by itself at every login.
If this is the first time, make a pairing code with the command below and paste it into Pitter under Settings > Daemons · remote.
  ./runtime/node daemon.mjs pair
Screen viewing is off. Turn it on in Pitter under Settings > Daemons · remote, and if a permission prompt appears on this Mac, allow it.`

/** On a Mac only the screen is handled, so there are no terminals to end. */
async function manageMac(command: 'install' | 'uninstall', here: string, flags: { data?: boolean }): Promise<void> {
  if (command === 'uninstall') {
    if (flags.data) throw new Error('--data cannot be used on a Mac. The data folder is always kept')
    await uninstallMac({ home: homedir(), exec: runFile })
    return console.log('Removed')
  }
  await installMac({ from: here, home: homedir(), exec: runFile })
  console.log(MAC_INSTALLED)
}
