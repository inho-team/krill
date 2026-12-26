import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { readCurrent, writeCurrent } from '../src/install/current.js'
import { refuseSelf } from '../src/install/install.js'
import { runLauncher } from '../src/install/launcher.js'
import { askLauncher } from '../src/install/launcher-status.js'
import { agentPlists, installMac, uninstallMac } from '../src/install/mac.js'
import { tailscaleCli } from '../src/main.js'
import { macLauncher, type Exec } from '../src/screen-module/launcher-mac.js'
import { cleanup, root as packageRoot, testDir, waitFor } from './helpers.js'

type OnFinished = (fn: () => Promise<void> | void) => void
const run = promisify(execFile)
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const script = join(packageRoot, 'out/app/daemon.mjs')

const DAEMON = 'dev.krill.daemon'
const SCREEN = 'dev.krill.screen'
const BUNDLE = 'krill Screen.app'
const EXE = 'Contents/MacOS/krill-screen'
const domain = () => `gui/${process.getuid!()}`
const notFound = (label: string) => new Error(`launchctl print: Bad request.\nCould not find service "${label}"`)
const printed = (state: string) => `${domain()}/x = {\n\tactive count = 1\n\tstate = ${state}\n\n\tpid = 1\n}\n`
const infoPlist = (id = SCREEN) => `<plist><dict><key>CFBundleIdentifier</key>\n  <string>${id}</string></dict></plist>`

/** A fake daemon that sends ready as soon as it starts. */
const stub = (name: string) => `// ${name}
process.on('message', () => process.exit(0))
process.on('disconnect', () => process.exit(0))
process.send({ type: 'ready' })
`

/** Creates a folder like an unpacked bundle. */
function makePack(dir: string, files: Record<string, string> = {}): string {
  const all: Record<string, string> = {
    'daemon.mjs': stub('a'),
    'runtime/node': 'node',
    'runtime/launcher.mjs': 'launcher',
    'runtime/NOTICE.md': 'notice',
    [`${BUNDLE}/Contents/Info.plist`]: infoPlist(),
    [`${BUNDLE}/${EXE}`]: 'app 1',
    [`${BUNDLE}/Contents/_CodeSignature/CodeResources`]: 'signature',
    ...files,
  }
  for (const [name, data] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), data)
  }
  for (const name of ['runtime/node', `${BUNDLE}/${EXE}`]) chmodSync(join(dir, name), 0o755)
  const hashes = Object.fromEntries(Object.entries(all).map(([n, data]) => [n, sha256(data)]))
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ sha256: hashes }))
  return dir
}

async function plist(path: string): Promise<Record<string, unknown>> {
  return JSON.parse((await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path])).stdout) as Record<
    string,
    unknown
  >
}

/** Runs the launcher in this process instead of launchd. The real launchctl, tailscale and tccutil are not called. */
function world(onFinished: OnFinished) {
  const base = testDir()
  const home = join(base, '김 a&b')
  const support = join(home, 'Library/Application Support/krill')
  const root = join(support, 'daemon')
  const dataDir = join(support, 'daemon-data')
  const agents = join(home, 'Library/LaunchAgents')
  const app = join(home, 'Applications', BUNDLE)
  const loaded = new Map<string, { running: boolean }>()
  const calls: string[][] = []
  const logs: string[] = []
  const running: Promise<void>[] = []
  /** Permission records that were cleared, with the app present at that time and the number of items loaded in launchd */
  const resets: { args: string[]; app: string | false; loaded: number }[] = []
  /** How many times bootstrap fails right after bootout */
  const busy = { left: 0 }
  /** Makes launchctl misbehave on purpose. */
  const odd: {
    onBootout?: (label: string) => void
    bootoutFails?: boolean
    stays?: string
    appIgnoresKill?: boolean
    tccutilFails?: boolean
  } = {}
  let serving: object = {}
  mkdirSync(home, { recursive: true })
  const stopDaemon = () => {
    const current = readCurrent(root)
    if (current) writeCurrent(root, { ...current, stopped: true })
  }
  onFinished(async () => {
    stopDaemon()
    await Promise.all(running)
    await cleanup(base)
  })

  const exec: Exec = async (file, args) => {
    calls.push([file, ...args])
    if (file === 'tailscale') return args[1] === 'status' ? JSON.stringify(serving) : ''
    if (file === 'tccutil') {
      if (odd.tccutilFails) throw new Error('tccutil reset: failed')
      resets.push({ args, app: existsSync(app) && readFileSync(join(app, EXE), 'utf8'), loaded: loaded.size })
      return ''
    }
    expect(file).toBe('launchctl')
    if (args[0] === 'bootstrap') {
      expect(args[1]).toBe(domain())
      if (busy.left-- > 0) throw new Error('launchctl bootstrap: Bootstrap failed: 5: Input/output error')
      const { Label, ProgramArguments: argv } = (await plist(args[2]!)) as { Label: string; ProgramArguments: string[] }
      if (loaded.has(Label)) throw new Error('launchctl bootstrap: Bootstrap failed: 5: Input/output error')
      const service = { running: Label === DAEMON }
      loaded.set(Label, service)
      if (Label === DAEMON) {
        for (const path of argv.slice(0, 2)) expect(existsSync(path)).toBe(true)
        const ran = runLauncher({ root: argv[2]!, dataDir, pollMs: 20, backoffMs: [20], args: argv.slice(3) })
        running.push(ran.then(() => void (service.running = false)))
      }
      return ''
    }
    const label = args.at(-1)!.slice(domain().length + 1)
    const service = loaded.get(label)
    if (!service) throw notFound(label)
    if (args[0] === 'print') return printed(service.running ? 'running' : 'not running')
    if (args[0] === 'bootout') {
      if (label === DAEMON && service.running) stopDaemon()
      odd.onBootout?.(label)
      // Unloading goes on for a moment after the command ends.
      if (odd.stays !== label) setTimeout(() => loaded.delete(label), 30)
      if (odd.bootoutFails) throw new Error('launchctl bootout: Boot-out failed: 36: Operation now in progress')
    }
    if (args[0] === 'kill' && !odd.appIgnoresKill) service.running = false
    return ''
  }
  const verbs = () => calls.filter(([file, verb]) => file === 'launchctl' && verb !== 'print').map((c) => c[1])
  const log = (line: string) => logs.push(line)
  /** Makes it accept on the socket but not answer, like a stuck launcher. It ends only when launchd unloads it. */
  const hangLauncher = async () => {
    const current = readCurrent(root)!
    stopDaemon()
    await Promise.all(running)
    writeCurrent(root, current)
    const sockets: Socket[] = []
    const server = createServer((socket) => void sockets.push(socket.on('error', () => undefined)))
    await new Promise<void>((r) => server.listen(join(root, 'l.sock'), r))
    const end = () => {
      server.close()
      for (const socket of sockets) socket.destroy()
    }
    onFinished(end)
    loaded.get(DAEMON)!.running = true
    odd.onBootout = (label) => {
      if (label === DAEMON) end()
    }
  }
  return {
    home,
    root,
    dataDir,
    agents,
    app,
    loaded,
    calls,
    logs,
    busy,
    odd,
    resets,
    verbs,
    hangLauncher,
    serve: (status: object) => (serving = status),
    pack: (name: string, files?: Record<string, string>) => makePack(join(base, name), files),
    install: (from: string) => installMac({ from, home, exec, log }),
    uninstall: (unloadMs?: number) => uninstallMac({ home, exec, log, ...(unloadMs ? { unloadMs } : {}) }),
  }
}

describe.skipIf(process.platform !== 'darwin')('Mac installation', () => {
  test('creates two agents and passes the plutil check', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    expect(await w.install(w.pack('p'))).toEqual({ appChanged: true })
    const { runtime, app } = readCurrent(w.root)!
    expect(app).toBe(sha256(stub('a')).slice(0, 12))
    expect(await askLauncher(w.root)).toEqual({ runtime, app, ready: true })
    const files = [DAEMON, SCREEN].map((l) => join(w.agents, `${l}.plist`))
    await run('/usr/bin/plutil', ['-lint', ...files])
    const at = join(w.root, 'runtime', runtime)
    expect(await plist(files[0]!)).toEqual({
      Label: DAEMON,
      ProgramArguments: [join(at, 'node'), join(at, 'launcher.mjs'), w.root, '--no-terminals'],
      RunAtLoad: true,
      KeepAlive: { SuccessfulExit: false },
      LimitLoadToSessionType: 'Aqua',
      Umask: 0o77,
    })
    // Without RunAtLoad and KeepAlive, it starts only when the daemon calls for it.
    expect(await plist(files[1]!)).toEqual({
      Label: SCREEN,
      ProgramArguments: [join(w.app, EXE), '--dir', w.dataDir],
      ProcessType: 'Interactive',
      StandardErrorPath: join(w.root, 'screen.log'),
      ThrottleInterval: 1,
    })
    for (const file of files) expect(statSync(file).mode & 0o777).toBe(0o644)
    expect(statSync(join(w.root, 'current.json')).mode & 0o777).toBe(0o600)
    for (const dir of [w.root, w.dataDir]) expect(statSync(dir).mode & 0o777).toBe(0o700)
    for (const file of [join(at, 'node'), join(w.app, EXE)]) expect(statSync(file).mode & 0o777).toBe(0o755)
    expect(readFileSync(join(w.app, 'Contents/_CodeSignature/CodeResources'), 'utf8')).toBe('signature')
    expect([...w.loaded.keys()].sort()).toEqual([DAEMON, SCREEN])
    expect(w.verbs()).not.toContain('kickstart')
  })

  test('the plist is correct even with Korean characters, spaces and & in the home path', async ({
    onTestFinished,
  }) => {
    const dir = testDir()
    onTestFinished(() => cleanup(dir))
    mkdirSync(dir)
    const home = `/Users/김 <a> & "b" 'c'`
    const { daemon, screen } = agentPlists({ home, runtime: 'r1' })
    writeFileSync(join(dir, 'd.plist'), daemon)
    writeFileSync(join(dir, 's.plist'), screen)
    const root = `${home}/Library/Application Support/krill/daemon`
    expect((await plist(join(dir, 'd.plist'))).ProgramArguments).toEqual([
      `${root}/runtime/r1/node`,
      `${root}/runtime/r1/launcher.mjs`,
      root,
      '--no-terminals',
    ])
    expect((await plist(join(dir, 's.plist'))).ProgramArguments).toEqual([
      `${home}/Applications/${BUNDLE}/${EXE}`,
      '--dir',
      `${root}-data`,
    ])
  })

  test('does not replace the app if it is the same, and gives appChanged if it differs', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    const again = /allowed again/
    expect(w.logs.join('\n')).not.toMatch(again)
    const before = statSync(w.app).ino
    w.calls.length = 0
    expect(await w.install(w.pack('q', { 'daemon.mjs': stub('b') }))).toEqual({ appChanged: false })
    // If only the daemon file changed, launchd is left alone and the running launcher takes over.
    expect(w.verbs()).toEqual([])
    expect(await askLauncher(w.root)).toMatchObject({ app: sha256(stub('b')).slice(0, 12), ready: true })
    expect(statSync(w.app).ino).toBe(before)

    // If the app is running, it is replaced after it ends.
    w.loaded.get(SCREEN)!.running = true
    expect(await w.install(w.pack('r', { [`${BUNDLE}/${EXE}`]: 'app 2' }))).toEqual({ appChanged: true })
    expect(w.calls).toContainEqual(['launchctl', 'kill', 'SIGTERM', `${domain()}/${SCREEN}`])
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')
    expect(statSync(join(w.app, EXE)).mode & 0o777).toBe(0o755)
    expect(readdirSync(dirname(w.app))).toEqual([BUNDLE])
    expect(w.logs.join('\n')).toMatch(again)
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test("clears that app's permission records only when the app changes, and finishes installing and removing even if that fails", async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    // Without the bundle ID, the permissions of every app are cleared. Clear while the app exists and is not running.
    const both = (app: string) =>
      ['ScreenCapture', 'Accessibility'].map((service) => ({
        args: ['reset', service, SCREEN],
        app,
        loaded: 0,
      }))
    await w.install(w.pack('p'))
    expect(w.resets.splice(0)).toEqual(both('app 1'))
    await w.install(w.pack('q', { 'daemon.mjs': stub('b'), 'runtime/launcher.mjs': 'launcher 2' }))
    expect(w.resets).toEqual([])
    await w.install(w.pack('r', { [`${BUNDLE}/${EXE}`]: 'app 2' }))
    expect(w.resets.splice(0)).toEqual(both('app 1')) // done before replacing, so that the next install clears again even if the replacement is interrupted
    expect(w.logs.join('\n')).not.toContain('tccutil')
    await w.uninstall()
    expect(w.resets.splice(0)).toEqual(both('app 2'))

    w.odd.tccutilFails = true
    const byHand = `  tccutil reset ScreenCapture ${SCREEN}\n  tccutil reset Accessibility ${SCREEN}`
    expect(await w.install(w.pack('s'))).toEqual({ appChanged: true })
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
    expect(w.calls.filter(([file]) => file === 'tccutil').slice(-2)).toEqual(
      both('').map(({ args }) => ['tccutil', ...args]),
    )
    expect(w.logs.join('\n')).toContain(byHand)
    w.logs.length = 0
    await w.uninstall()
    expect(existsSync(w.app)).toBe(false)
    expect(w.logs.join('\n')).toContain(byHand)
  })

  test('registrations and the on/off state remain after reinstalling', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    writeFileSync(join(w.dataDir, 'clients.json'), '[1]')
    writeFileSync(join(w.dataDir, 'screen.json'), '{"enabled":true}')
    const before = readCurrent(w.root)!
    const pack = w.pack('q', { 'runtime/launcher.mjs': 'launcher 2' })
    w.calls.length = 0
    w.busy.left = 2
    await w.install(pack)
    // If the launcher or node changed, unloads from launchd and loads again with the new plist.
    const after = readCurrent(w.root)!
    expect(after.runtime).not.toBe(before.runtime)
    expect(after.stopped).toBeUndefined()
    expect(w.verbs()).toEqual(['bootout', 'bootout', ...Array<string>(4).fill('bootstrap')])
    const { ProgramArguments } = await plist(join(w.agents, `${DAEMON}.plist`))
    expect((ProgramArguments as string[])[0]).toContain(after.runtime)
    expect(await askLauncher(w.root)).toEqual({ runtime: after.runtime, app: after.app, ready: true })
    // Installing the identical bundle again stops nothing.
    w.calls.length = 0
    expect(await w.install(pack)).toEqual({ appChanged: false })
    expect(w.verbs()).toEqual([])
    expect(readFileSync(join(w.dataDir, 'clients.json'), 'utf8')).toBe('[1]')
    expect(readFileSync(join(w.dataDir, 'screen.json'), 'utf8')).toBe('{"enabled":true}')
  })

  test('can be installed again after removal or while the launcher is off', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const pack = w.pack('p')
    await w.install(pack)
    // Leaves only stopped, like a removal interrupted partway. The launcher ends on its own.
    writeCurrent(w.root, { ...readCurrent(w.root)!, stopped: true })
    await waitFor(() => expect(w.loaded.get(DAEMON)!.running).toBe(false))
    await w.install(pack)
    expect(readCurrent(w.root)!.stopped).toBeUndefined()
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
    await w.uninstall()
    expect(await w.install(pack)).toEqual({ appChanged: true })
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test('removal deletes only Pitter files and keeps the data folder and serve entries that are not ours', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    writeFileSync(join(w.dataDir, 'clients.json'), '[]')
    const others = [
      join(w.agents, 'com.other.plist'),
      join(w.home, 'Applications/Other.app'),
      join(dirname(w.root), 'krill.db'),
    ]
    for (const file of others) writeFileSync(file, 'not ours')
    writeFileSync(join(w.root, 'screen.log'), 'why it ended')
    w.serve({ TCP: { 47810: { TCPForward: '127.0.0.1:5432' }, 443: { HTTPS: true } } })
    w.logs.length = 0
    let before: string[] = []
    w.odd.onBootout = () => {
      if (before.length === 0) before = [...w.logs]
    }
    await w.uninstall()
    // Unloads only after reporting everything that will be unloaded and deleted.
    expect(w.verbs().slice(-2)).toEqual(['bootout', 'bootout'])
    expect(before).toEqual(
      expect.arrayContaining([DAEMON, SCREEN].map((l) => expect.stringContaining(`Unloading: ${l}`))),
    )
    const removed = [w.app, join(w.agents, `${DAEMON}.plist`), join(w.agents, `${SCREEN}.plist`), w.root]
    for (const path of removed) {
      expect(existsSync(path)).toBe(false)
      expect(before.join('\n')).toContain(path)
    }
    for (const path of [...others, join(w.dataDir, 'clients.json')]) expect(existsSync(path)).toBe(true)
    expect(w.loaded.size).toBe(0)
    expect(await askLauncher(w.root)).toBeUndefined()
    expect(w.calls.filter(([file]) => file === 'tailscale')).toEqual([['tailscale', 'serve', 'status', '--json']])

    // If the entry is ours, only that one is turned off. Calling it again after it is deleted is fine.
    w.serve({ TCP: { 47810: { TCPForward: '127.0.0.1:47810' }, 443: { HTTPS: true } } })
    await w.uninstall()
    expect(w.calls.at(-1)).toEqual(['tailscale', 'serve', '--tcp=47810', 'off'])
    expect(w.logs.join('\n')).toContain('47810')
  })

  test('even if the launcher is stuck and does not answer, unloads it through launchd and installs again or removes', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    const pack = w.pack('p')
    await w.install(pack)
    await w.hangLauncher()
    await w.install(pack)
    expect(w.logs.join('\n')).toContain('does not answer')
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })

    await w.hangLauncher()
    await w.uninstall()
    expect(w.loaded.size).toBe(0)
    for (const path of [w.root, w.app]) expect(existsSync(path)).toBe(false)
  })

  test('even if the screen app does not end, unloads it through launchd and installs again or removes', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    w.odd.appIgnoresKill = true
    w.loaded.get(SCREEN)!.running = true
    expect(await w.install(w.pack('q', { [`${BUNDLE}/${EXE}`]: 'app 2' }))).toEqual({ appChanged: true })
    expect(w.logs.join('\n')).toContain('The screen app does not end')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')

    w.loaded.get(SCREEN)!.running = true
    await w.uninstall()
    expect(w.loaded.size).toBe(0)
    for (const path of [w.root, w.app]) expect(existsSync(path)).toBe(false)
  })

  test('if bootout reports failure but the item was unloaded, continues; if it is still there, deletes nothing', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    w.odd.bootoutFails = true
    await w.install(w.pack('q', { 'runtime/launcher.mjs': 'launcher 2' }))
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })

    w.odd.stays = DAEMON
    await expect(w.uninstall(300)).rejects.toThrow('Boot-out failed')
    for (const path of [join(w.root, 'runtime'), w.app, join(w.agents, `${DAEMON}.plist`)])
      expect(existsSync(path)).toBe(true)
    delete w.odd.stays
    await w.uninstall()
    expect(existsSync(w.root)).toBe(false)
  })

  test('installs and removes even if a partly written staging folder remains', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const left = ['screen.new', 'screen.old'].map((name) => join(w.root, name))
    // A leftover without Info.plist is inside our folder, so it is ours too.
    const leave = () => {
      for (const dir of left) {
        mkdirSync(join(dir, 'Contents/MacOS'), { recursive: true })
        writeFileSync(join(dir, EXE), 'partly written')
      }
    }
    leave()
    const pack = w.pack('p')
    await w.install(pack)
    for (const dir of left) expect(existsSync(dir)).toBe(false)
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 1')
    expect(readdirSync(dirname(w.app))).toEqual([BUNDLE])
    // Cleans up even if the app is unchanged.
    leave()
    expect(await w.install(pack)).toEqual({ appChanged: false })
    for (const dir of left) expect(existsSync(dir)).toBe(false)
    leave()
    await w.uninstall()
    expect(existsSync(w.root)).toBe(false)
  })

  test('if the new app cannot be put in place, restores the previous one; if it fails after that, leaves the permission notice', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    const pack = w.pack('q', { [`${BUNDLE}/${EXE}`]: 'app 2' })
    w.odd.onBootout = (label) => {
      if (label === SCREEN) renameSync(join(w.root, 'screen.new'), join(w.root, 'moved away'))
    }
    await expect(w.install(pack)).rejects.toThrow('install again')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 1')
    expect(w.logs.join('\n')).not.toContain('allowed again')

    // It was already unloaded above, so load it again.
    w.loaded.set(SCREEN, { running: false })
    const blocked = join(w.agents, `${SCREEN}.plist.tmp`)
    w.odd.onBootout = () => mkdirSync(blocked, { recursive: true })
    await expect(w.install(pack)).rejects.toThrow('install again')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')
    expect(w.logs.join('\n')).toContain('allowed again')
    rmdirSync(blocked)
    delete w.odd.onBootout
    await w.install(pack)
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test("neither replaces nor deletes someone else's app or agents with the same name", async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const info = join(w.app, 'Contents/Info.plist')
    mkdirSync(dirname(info), { recursive: true })
    writeFileSync(info, infoPlist('com.other'))
    await expect(w.install(w.pack('p'))).rejects.toThrow(BUNDLE)
    expect(existsSync(w.root)).toBe(false)
    renameSync(w.app, `${w.app}.bak`)

    const agent = join(w.agents, `${DAEMON}.plist`)
    const foreign = '<plist><dict><key>Label</key><string>com.other</string></dict></plist>'
    mkdirSync(w.agents, { recursive: true })
    writeFileSync(agent, foreign)
    await expect(w.install(w.pack('q'))).rejects.toThrow(`${DAEMON}.plist`)
    expect(existsSync(w.root)).toBe(false)
    expect(w.verbs()).toEqual([])

    renameSync(`${w.app}.bak`, w.app)
    w.loaded.set(DAEMON, { running: false })
    await w.uninstall()
    expect(readFileSync(agent, 'utf8')).toBe(foreign)
    expect(existsSync(info)).toBe(true)
    expect(w.loaded.has(DAEMON)).toBe(true)
    expect(w.resets).toEqual([])
    for (const path of [agent, w.app]) expect(w.logs.join('\n')).toContain(path)
  })

  test('changes nothing if the bundle is corrupt or has invalid names', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const broken = w.pack('p')
    writeFileSync(join(broken, BUNDLE, EXE), 'changed')
    await expect(w.install(broken)).rejects.toThrow('krill-screen')
    const missing = w.pack('q')
    unlinkSync(join(missing, 'runtime/node'))
    await expect(w.install(missing)).rejects.toThrow('runtime/node')
    for (const name of [`${BUNDLE}/../../x`, 'a b/x', `x/${BUNDLE}/y`])
      await expect(w.install(w.pack('r', { [name]: 'x' }))).rejects.toThrow('Invalid file name')
    expect(existsSync(join(w.home, 'Library'))).toBe(false)
    expect(w.calls).toEqual([])
  })

  test('the installed node cannot remove itself', () => {
    expect(() => refuseSelf('/h/krill/daemon', '/h/krill/daemon/runtime/r/node')).toThrow('cannot remove themselves')
    expect(() => refuseSelf('/h/krill/daemon', '/h/krill/daemon-data/node')).not.toThrow()
  })
})

describe.skipIf(process.platform !== 'darwin')('launcher of the screen app on a Mac', () => {
  /** states uses one entry per print call and keeps using the last one. undefined means not loaded. */
  function fake(states: (string | undefined)[], failing: string[] = [], graceMs = 150) {
    const calls: string[][] = []
    const exec: Exec = (file, args) => {
      expect(file).toBe('launchctl')
      expect(args.at(-1)).toBe(`${domain()}/${SCREEN}`)
      if (args[0] !== 'print') calls.push(args.slice(0, -1))
      if (failing.includes(args[0]!)) return Promise.reject(new Error('launchctl failed'))
      if (args[0] !== 'print') return Promise.resolve('')
      const state = states.length > 1 ? states.shift() : states[0]
      return state ? Promise.resolve(printed(state)) : Promise.reject(notFound(SCREEN))
    }
    return { launcher: macLauncher(exec, graceMs), calls }
  }

  test('launcher.stop does not call kill if the app has already ended', async () => {
    for (const states of [['not running'], [undefined], ['running', 'running', 'not running']]) {
      // Allow plenty of time so the wait does not end before three checks on slow CI. It returns as soon as it sees the app has ended.
      const { launcher, calls } = fake(states, [], 10_000)
      await launcher.stop()
      expect(calls).toEqual([])
    }
  })

  test('launcher.stop ends a remaining app by label and waits until it is gone', async () => {
    const calls: string[] = []
    let dying = 3
    const exec: Exec = (_, args) => {
      calls.push(args[0]!)
      if (args[0] === 'kill') expect(args).toEqual(['kill', 'SIGTERM', `${domain()}/${SCREEN}`])
      const killed = calls.includes('kill')
      return Promise.resolve(printed(killed && dying-- <= 0 ? 'not running' : 'running'))
    }
    // Leave enough time for four checks even on slow CI.
    await macLauncher(exec, 1000).stop()
    expect(calls.filter((c) => c === 'kill')).toHaveLength(1)
    expect(dying).toBeLessThan(0)
  })

  test('launcher.stop does not hang when it cannot end the app, but ends with failure', async () => {
    await expect(fake(['running']).launcher.stop()).rejects.toMatchObject({
      code: 'stop_timeout',
      message: 'The screen app does not end',
    })
    const broken = fake(['running'], ['print', 'kill'])
    await expect(broken.launcher.stop()).rejects.toThrow()
    expect(broken.calls).toEqual([['kill', 'SIGTERM']])
  })

  test('launcher.start ends the previous app if it remains and starts a new one', async () => {
    for (const [state, args] of [
      ['not running', ['kickstart']],
      ['running', ['kickstart', '-k']],
    ] as const) {
      const { launcher, calls } = fake([state])
      await launcher.start()
      expect(calls).toEqual([args])
    }
    await expect(fake(['not running'], ['kickstart']).launcher.start()).rejects.toThrow('launchctl failed')
  })
})

describe.skipIf(process.platform !== 'darwin')('commands on a Mac', () => {
  test('serve --no-terminals handles the screen, and with screen on starts the app through launchd', async ({
    onTestFinished,
  }) => {
    const base = testDir()
    onTestFinished(() => cleanup(base))
    const bin = join(base, 'bin')
    const dir = join(base, 'data')
    const calls = join(base, 'calls')
    mkdirSync(bin, { recursive: true })
    // Puts only this folder in PATH so the real launchctl is not reached.
    const fakeCtl = `#!/bin/sh\necho "$@" >> '${calls}'\n[ "$1" = print ] || exit 0\necho 'Could not find service "x"' >&2\nexit 113\n`
    writeFileSync(join(bin, 'launchctl'), fakeCtl, { mode: 0o755 })
    const serve = [script, 'serve', '--no-terminals', '--dir', dir, '--port', '0', '--no-tailscale']
    const daemon = spawn(process.execPath, serve, {
      env: { PATH: bin, HOME: base },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const exited = new Promise((r) => daemon.once('close', r))
    onTestFinished(async () => {
      daemon.kill()
      await exited
    })
    let log = ''
    daemon.stdout.on('data', (d) => (log += d))
    const port = await waitFor(() => Number(/127\.0\.0\.1:(\d+)/.exec(log)![1]))
    const clients = new Clients(dir)
    const { token } = clients.claim(clients.createCode())!
    const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/screen`, { headers: { authorization: `Bearer ${token}` } })
    const refused = await new Promise((r) => ws.once('error', (e) => r(e.message)))
    // A daemon that does not handle the screen gives 404.
    expect(refused).toContain('403')
    expect(existsSync(calls)).toBe(false)

    const { stdout } = await run(process.execPath, [script, 'screen', 'on', '--dir', dir])
    expect(stdout).toContain('as if sitting in front of it')
    await waitFor(() => expect(readFileSync(calls, 'utf8')).toContain(`kickstart ${domain()}/${SCREEN}\n`))
  })

  test('the default data folder of the commands is Application Support', async ({ onTestFinished }) => {
    const home = testDir()
    onTestFinished(() => cleanup(home))
    const command = async (...args: string[]) =>
      (await run(process.execPath, [script, ...args], { env: { HOME: home, PATH: '' } })).stdout
    expect(await command('status')).toContain('Not installed')
    expect(existsSync(home)).toBe(false)
    await command('screen', 'on')
    const dataDir = join(home, 'Library/Application Support/krill/daemon-data')
    expect(readFileSync(join(dataDir, 'screen.json'), 'utf8')).toContain('true')
    expect(statSync(dataDir).mode & 0o777).toBe(0o700)
    await command('pair', '--address', '100.64.0.9')
    expect(existsSync(join(dataDir, 'code.json'))).toBe(true)
    await expect(command('uninstall', '--data')).rejects.toThrow('--data')
  })

  test('tailscale uses the one inside the app first', () => {
    const bundled = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
    expect(tailscaleCli('darwin', (path) => path === bundled)).toBe(bundled)
    expect(tailscaleCli('darwin', () => false)).toBe('tailscale')
    expect(tailscaleCli('linux', () => true)).toBe('tailscale')
  })
})
