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

/** 켜지면 바로 ready를 보내는 가짜 데몬. */
const stub = (name: string) => `// ${name}
process.on('message', () => process.exit(0))
process.on('disconnect', () => process.exit(0))
process.send({ type: 'ready' })
`

/** 묶음을 푼 폴더를 만든다. */
function makePack(dir: string, files: Record<string, string> = {}): string {
  const all: Record<string, string> = {
    'daemon.mjs': stub('a'),
    'runtime/node': 'node',
    'runtime/launcher.mjs': 'launcher',
    'runtime/NOTICE.md': '고지',
    [`${BUNDLE}/Contents/Info.plist`]: infoPlist(),
    [`${BUNDLE}/${EXE}`]: 'app 1',
    [`${BUNDLE}/Contents/_CodeSignature/CodeResources`]: '서명',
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

/** launchd 대신 launcher를 이 프로세스에서 돌린다. 진짜 launchctl, tailscale, tccutil은 부르지 않는다. */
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
  /** 지운 권한 기록과, 그때 있던 앱과 launchd에 올린 것의 수 */
  const resets: { args: string[]; app: string | false; loaded: number }[] = []
  /** bootout 바로 뒤의 bootstrap이 실패하는 횟수 */
  const busy = { left: 0 }
  /** launchctl이 일부러 다르게 굴게 한다. */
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
      if (odd.tccutilFails) throw new Error('tccutil reset: 실패')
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
      // 내리는 일은 명령이 끝난 뒤에도 잠깐 이어진다.
      if (odd.stays !== label) setTimeout(() => loaded.delete(label), 30)
      if (odd.bootoutFails) throw new Error('launchctl bootout: Boot-out failed: 36: Operation now in progress')
    }
    if (args[0] === 'kill' && !odd.appIgnoresKill) service.running = false
    return ''
  }
  const verbs = () => calls.filter(([file, verb]) => file === 'launchctl' && verb !== 'print').map((c) => c[1])
  const log = (line: string) => logs.push(line)
  /** launcher가 멈춘 것처럼, 소켓은 받지만 답하지 않게 바꾼다. launchd가 내려야 끝난다. */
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

describe.skipIf(process.platform !== 'darwin')('맥 설치', () => {
  test('두 에이전트를 만들고 plutil 검사를 통과한다', async ({ onTestFinished }) => {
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
    // RunAtLoad와 KeepAlive가 없어야 데몬이 부를 때만 뜬다.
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
    expect(readFileSync(join(w.app, 'Contents/_CodeSignature/CodeResources'), 'utf8')).toBe('서명')
    expect([...w.loaded.keys()].sort()).toEqual([DAEMON, SCREEN])
    expect(w.verbs()).not.toContain('kickstart')
  })

  test('홈 경로에 한글·공백·&가 있어도 plist가 맞다', async ({ onTestFinished }) => {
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

  test('앱이 같으면 바꾸지 않고, 다르면 appChanged', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    const again = /다시 허용/
    expect(w.logs.join('\n')).not.toMatch(again)
    const before = statSync(w.app).ino
    w.calls.length = 0
    expect(await w.install(w.pack('q', { 'daemon.mjs': stub('b') }))).toEqual({ appChanged: false })
    // 데몬 파일만 바뀌면 launchd를 건드리지 않고 켜진 launcher가 이어받는다.
    expect(w.verbs()).toEqual([])
    expect(await askLauncher(w.root)).toMatchObject({ app: sha256(stub('b')).slice(0, 12), ready: true })
    expect(statSync(w.app).ino).toBe(before)

    // 앱이 떠 있으면 끝난 다음에 바꾼다.
    w.loaded.get(SCREEN)!.running = true
    expect(await w.install(w.pack('r', { [`${BUNDLE}/${EXE}`]: 'app 2' }))).toEqual({ appChanged: true })
    expect(w.calls).toContainEqual(['launchctl', 'kill', 'SIGTERM', `${domain()}/${SCREEN}`])
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')
    expect(statSync(join(w.app, EXE)).mode & 0o777).toBe(0o755)
    expect(readdirSync(dirname(w.app))).toEqual([BUNDLE])
    expect(w.logs.join('\n')).toMatch(again)
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test('앱이 바뀔 때만 그 앱의 권한 기록을 지우고, 실패해도 설치와 제거를 마친다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    // 번들 ID가 빠지면 모든 앱의 권한이 지워진다. 앱이 있고 떠 있지 않을 때 지운다.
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
    expect(w.resets.splice(0)).toEqual(both('app 1')) // 바꾸다 끊겨도 다음 설치가 다시 지우게, 바꾸기 전에 한다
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

  test('다시 설치해도 등록 정보와 켜짐 상태가 남는다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    writeFileSync(join(w.dataDir, 'clients.json'), '[1]')
    writeFileSync(join(w.dataDir, 'screen.json'), '{"enabled":true}')
    const before = readCurrent(w.root)!
    const pack = w.pack('q', { 'runtime/launcher.mjs': 'launcher 2' })
    w.calls.length = 0
    w.busy.left = 2
    await w.install(pack)
    // launcher나 node가 바뀌면 launchd에서 내렸다가 새 plist로 다시 올린다.
    const after = readCurrent(w.root)!
    expect(after.runtime).not.toBe(before.runtime)
    expect(after.stopped).toBeUndefined()
    expect(w.verbs()).toEqual(['bootout', 'bootout', ...Array<string>(4).fill('bootstrap')])
    const { ProgramArguments } = await plist(join(w.agents, `${DAEMON}.plist`))
    expect((ProgramArguments as string[])[0]).toContain(after.runtime)
    expect(await askLauncher(w.root)).toEqual({ runtime: after.runtime, app: after.app, ready: true })
    // 똑같은 묶음을 다시 설치하면 아무것도 멈추지 않는다.
    w.calls.length = 0
    expect(await w.install(pack)).toEqual({ appChanged: false })
    expect(w.verbs()).toEqual([])
    expect(readFileSync(join(w.dataDir, 'clients.json'), 'utf8')).toBe('[1]')
    expect(readFileSync(join(w.dataDir, 'screen.json'), 'utf8')).toBe('{"enabled":true}')
  })

  test('제거한 뒤나 launcher가 꺼진 상태에서도 다시 설치된다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const pack = w.pack('p')
    await w.install(pack)
    // 제거하다 멈춘 것처럼 stopped만 남긴다. launcher는 스스로 끝난다.
    writeCurrent(w.root, { ...readCurrent(w.root)!, stopped: true })
    await waitFor(() => expect(w.loaded.get(DAEMON)!.running).toBe(false))
    await w.install(pack)
    expect(readCurrent(w.root)!.stopped).toBeUndefined()
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
    await w.uninstall()
    expect(await w.install(pack)).toEqual({ appChanged: true })
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test('제거는 Pitter 파일만 지우고 자료 폴더와 남의 serve 항목을 남긴다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    writeFileSync(join(w.dataDir, 'clients.json'), '[]')
    const others = [
      join(w.agents, 'com.other.plist'),
      join(w.home, 'Applications/Other.app'),
      join(dirname(w.root), 'krill.db'),
    ]
    for (const file of others) writeFileSync(file, '남의 것')
    writeFileSync(join(w.root, 'screen.log'), '끝난 이유')
    w.serve({ TCP: { 47810: { TCPForward: '127.0.0.1:5432' }, 443: { HTTPS: true } } })
    w.logs.length = 0
    let before: string[] = []
    w.odd.onBootout = () => {
      if (before.length === 0) before = [...w.logs]
    }
    await w.uninstall()
    // 내릴 것과 지울 것을 모두 알린 다음에 내린다.
    expect(w.verbs().slice(-2)).toEqual(['bootout', 'bootout'])
    expect(before).toEqual(expect.arrayContaining([DAEMON, SCREEN].map((l) => expect.stringContaining(`내린다: ${l}`))))
    const removed = [w.app, join(w.agents, `${DAEMON}.plist`), join(w.agents, `${SCREEN}.plist`), w.root]
    for (const path of removed) {
      expect(existsSync(path)).toBe(false)
      expect(before.join('\n')).toContain(path)
    }
    for (const path of [...others, join(w.dataDir, 'clients.json')]) expect(existsSync(path)).toBe(true)
    expect(w.loaded.size).toBe(0)
    expect(await askLauncher(w.root)).toBeUndefined()
    expect(w.calls.filter(([file]) => file === 'tailscale')).toEqual([['tailscale', 'serve', 'status', '--json']])

    // 우리 항목이면 그것만 끈다. 이미 지운 뒤에 또 불러도 된다.
    w.serve({ TCP: { 47810: { TCPForward: '127.0.0.1:47810' }, 443: { HTTPS: true } } })
    await w.uninstall()
    expect(w.calls.at(-1)).toEqual(['tailscale', 'serve', '--tcp=47810', 'off'])
    expect(w.logs.join('\n')).toContain('47810')
  })

  test('launcher가 멈춰 답하지 않아도 launchd로 내리고 다시 설치하거나 제거한다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const pack = w.pack('p')
    await w.install(pack)
    await w.hangLauncher()
    await w.install(pack)
    expect(w.logs.join('\n')).toContain('답하지 않는다')
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })

    await w.hangLauncher()
    await w.uninstall()
    expect(w.loaded.size).toBe(0)
    for (const path of [w.root, w.app]) expect(existsSync(path)).toBe(false)
  })

  test('화면 앱이 끝나지 않아도 launchd로 내리고 다시 설치하거나 제거한다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    w.odd.appIgnoresKill = true
    w.loaded.get(SCREEN)!.running = true
    expect(await w.install(w.pack('q', { [`${BUNDLE}/${EXE}`]: 'app 2' }))).toEqual({ appChanged: true })
    expect(w.logs.join('\n')).toContain('화면 앱이 끝나지 않는다')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')

    w.loaded.get(SCREEN)!.running = true
    await w.uninstall()
    expect(w.loaded.size).toBe(0)
    for (const path of [w.root, w.app]) expect(existsSync(path)).toBe(false)
  })

  test('bootout이 실패로 나와도 내려갔으면 계속하고, 남아 있으면 지우지 않는다', async ({ onTestFinished }) => {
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

  test('쓰다 만 준비 폴더가 남아 있어도 설치하고 제거한다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const left = ['screen.new', 'screen.old'].map((name) => join(w.root, name))
    // Info.plist 없이 남은 것도 우리 폴더 안이라 우리 것이다.
    const leave = () => {
      for (const dir of left) {
        mkdirSync(join(dir, 'Contents/MacOS'), { recursive: true })
        writeFileSync(join(dir, EXE), '쓰다 맒')
      }
    }
    leave()
    const pack = w.pack('p')
    await w.install(pack)
    for (const dir of left) expect(existsSync(dir)).toBe(false)
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 1')
    expect(readdirSync(dirname(w.app))).toEqual([BUNDLE])
    // 앱이 그대로여도 정리한다.
    leave()
    expect(await w.install(pack)).toEqual({ appChanged: false })
    for (const dir of left) expect(existsSync(dir)).toBe(false)
    leave()
    await w.uninstall()
    expect(existsSync(w.root)).toBe(false)
  })

  test('새 앱을 넣지 못하면 앞의 앱을 되돌리고, 넣은 뒤 실패하면 권한 안내를 남긴다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    const pack = w.pack('q', { [`${BUNDLE}/${EXE}`]: 'app 2' })
    w.odd.onBootout = (label) => {
      if (label === SCREEN) renameSync(join(w.root, 'screen.new'), join(w.root, '빼돌림'))
    }
    await expect(w.install(pack)).rejects.toThrow('다시 설치한다')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 1')
    expect(w.logs.join('\n')).not.toContain('다시 허용')

    // 앞에서 이미 내렸으므로 다시 올려 둔다.
    w.loaded.set(SCREEN, { running: false })
    const blocked = join(w.agents, `${SCREEN}.plist.tmp`)
    w.odd.onBootout = () => mkdirSync(blocked, { recursive: true })
    await expect(w.install(pack)).rejects.toThrow('다시 설치한다')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')
    expect(w.logs.join('\n')).toContain('다시 허용')
    rmdirSync(blocked)
    delete w.odd.onBootout
    await w.install(pack)
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test('이름이 같은 남의 앱과 에이전트는 바꾸지도 지우지도 않는다', async ({ onTestFinished }) => {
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

  test('묶음이 깨졌거나 이름이 이상하면 아무것도 바꾸지 않는다', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const broken = w.pack('p')
    writeFileSync(join(broken, BUNDLE, EXE), '바뀜')
    await expect(w.install(broken)).rejects.toThrow('krill-screen')
    const missing = w.pack('q')
    unlinkSync(join(missing, 'runtime/node'))
    await expect(w.install(missing)).rejects.toThrow('runtime/node')
    for (const name of [`${BUNDLE}/../../x`, 'a b/x', `x/${BUNDLE}/y`])
      await expect(w.install(w.pack('r', { [name]: 'x' }))).rejects.toThrow('이상하다')
    expect(existsSync(join(w.home, 'Library'))).toBe(false)
    expect(w.calls).toEqual([])
  })

  test('설치된 node로는 자신을 지울 수 없다', () => {
    expect(() => refuseSelf('/h/krill/daemon', '/h/krill/daemon/runtime/r/node')).toThrow('자신을 지울 수 없다')
    expect(() => refuseSelf('/h/krill/daemon', '/h/krill/daemon-data/node')).not.toThrow()
  })
})

describe.skipIf(process.platform !== 'darwin')('맥의 화면 앱 launcher', () => {
  /** states는 print를 부를 때마다 하나씩 쓰고 마지막 것을 계속 쓴다. undefined는 올리지 않은 것이다. */
  function fake(states: (string | undefined)[], failing: string[] = [], graceMs = 150) {
    const calls: string[][] = []
    const exec: Exec = (file, args) => {
      expect(file).toBe('launchctl')
      expect(args.at(-1)).toBe(`${domain()}/${SCREEN}`)
      if (args[0] !== 'print') calls.push(args.slice(0, -1))
      if (failing.includes(args[0]!)) return Promise.reject(new Error('launchctl 실패'))
      if (args[0] !== 'print') return Promise.resolve('')
      const state = states.length > 1 ? states.shift() : states[0]
      return state ? Promise.resolve(printed(state)) : Promise.reject(notFound(SCREEN))
    }
    return { launcher: macLauncher(exec, graceMs), calls }
  }

  test('launcher.stop은 앱이 이미 끝났으면 kill을 부르지 않는다', async () => {
    for (const states of [['not running'], [undefined], ['running', 'running', 'not running']]) {
      // 느린 CI에서 세 번 묻기 전에 기다림이 끝나지 않게 넉넉히 준다. 끝난 것을 보면 바로 돌아온다.
      const { launcher, calls } = fake(states, [], 10_000)
      await launcher.stop()
      expect(calls).toEqual([])
    }
  })

  test('launcher.stop은 앱이 남아 있으면 라벨로 끝내고 사라질 때까지 기다린다', async () => {
    const calls: string[] = []
    let dying = 3
    const exec: Exec = (_, args) => {
      calls.push(args[0]!)
      if (args[0] === 'kill') expect(args).toEqual(['kill', 'SIGTERM', `${domain()}/${SCREEN}`])
      const killed = calls.includes('kill')
      return Promise.resolve(printed(killed && dying-- <= 0 ? 'not running' : 'running'))
    }
    // 느린 CI에서도 네 번 물어볼 만큼 둔다.
    await macLauncher(exec, 1000).stop()
    expect(calls.filter((c) => c === 'kill')).toHaveLength(1)
    expect(dying).toBeLessThan(0)
  })

  test('launcher.stop은 끝내지 못해도 멈춰 있지 않고 실패로 끝난다', async () => {
    await expect(fake(['running']).launcher.stop()).rejects.toMatchObject({
      code: 'stop_timeout',
      message: '화면 앱이 끝나지 않는다',
    })
    const broken = fake(['running'], ['print', 'kill'])
    await expect(broken.launcher.stop()).rejects.toThrow()
    expect(broken.calls).toEqual([['kill', 'SIGTERM']])
  })

  test('launcher.start는 앞의 앱이 남아 있으면 그것을 끝내고 새로 띄운다', async () => {
    for (const [state, args] of [
      ['not running', ['kickstart']],
      ['running', ['kickstart', '-k']],
    ] as const) {
      const { launcher, calls } = fake([state])
      await launcher.start()
      expect(calls).toEqual([args])
    }
    await expect(fake(['not running'], ['kickstart']).launcher.start()).rejects.toThrow('launchctl 실패')
  })
})

describe.skipIf(process.platform !== 'darwin')('맥의 명령', () => {
  test('serve --no-terminals는 화면을 맡고, screen on이면 launchd로 앱을 띄운다', async ({ onTestFinished }) => {
    const base = testDir()
    onTestFinished(() => cleanup(base))
    const bin = join(base, 'bin')
    const dir = join(base, 'data')
    const calls = join(base, 'calls')
    mkdirSync(bin, { recursive: true })
    // PATH에 이 폴더만 두어 진짜 launchctl에 닿지 않게 한다.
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
    // 화면을 맡지 않는 데몬은 404다.
    expect(refused).toContain('403')
    expect(existsSync(calls)).toBe(false)

    const { stdout } = await run(process.execPath, [script, 'screen', 'on', '--dir', dir])
    expect(stdout).toContain('앞에 앉은 것처럼')
    await waitFor(() => expect(readFileSync(calls, 'utf8')).toContain(`kickstart ${domain()}/${SCREEN}\n`))
  })

  test('명령의 기본 자료 폴더는 Application Support다', async ({ onTestFinished }) => {
    const home = testDir()
    onTestFinished(() => cleanup(home))
    const command = async (...args: string[]) =>
      (await run(process.execPath, [script, ...args], { env: { HOME: home, PATH: '' } })).stdout
    expect(await command('status')).toContain('설치하지 않았다')
    expect(existsSync(home)).toBe(false)
    await command('screen', 'on')
    const dataDir = join(home, 'Library/Application Support/krill/daemon-data')
    expect(readFileSync(join(dataDir, 'screen.json'), 'utf8')).toContain('true')
    expect(statSync(dataDir).mode & 0o777).toBe(0o700)
    await command('pair', '--address', '100.64.0.9')
    expect(existsSync(join(dataDir, 'code.json'))).toBe(true)
    await expect(command('uninstall', '--data')).rejects.toThrow('--data')
  })

  test('tailscale은 앱에 든 것을 먼저 쓴다', () => {
    const bundled = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
    expect(tailscaleCli('darwin', (path) => path === bundled)).toBe(bundled)
    expect(tailscaleCli('darwin', () => false)).toBe('tailscale')
    expect(tailscaleCli('linux', () => true)).toBe('tailscale')
  })
})
