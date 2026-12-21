import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { readCurrent, writeCurrent } from '../src/install/current.js'
import { install, stopLauncher, uninstall } from '../src/install/install.js'
import { runLauncher } from '../src/install/launcher.js'
import {
  askLauncher,
  endpointOf,
  holdLauncher,
  launcherId,
  type LauncherStatus,
} from '../src/install/launcher-status.js'
import { taskXml } from '../src/install/task-xml.js'
import { cleanup, conptyDllPath, hostBinary, isAlive, testDir, waitFor, win } from './helpers.js'
import { connectTo, daemonFile } from './installed.js'

type OnFinished = (fn: () => Promise<void> | void) => void
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const HOST = 'bin/orca-terminal-host.exe'

/** 켜지면 바로 ready를 보내는 가짜 데몬. */
const stub = (name: string) => `// ${name}
process.on('message', () => process.exit(0))
process.on('disconnect', () => process.exit(0))
process.send({ type: 'ready' })
`

/** 묶음을 푼 폴더를 만든다. */
function makePack(dir: string, files: Record<string, string | Buffer>) {
  const all: Record<string, string | Buffer> = {
    'launcher.mjs': 'launcher',
    'daemon.mjs': stub('a'),
    [HOST]: 'host',
    'bin/conpty/conpty.dll': 'dll',
    'bin/conpty/OpenConsole.exe': 'console',
    'NOTICE.md': '고지',
    ...files,
  }
  for (const [name, data] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), data)
  }
  // launcher가 실제로 실행한다.
  const node = join(dir, 'node.exe')
  if (win) copyFileSync(process.execPath, node)
  else {
    writeFileSync(node, `#!/bin/sh\nexec '${process.execPath}' "$@"\n`)
    chmodSync(node, 0o755)
  }
  const hashes = Object.fromEntries(
    [...Object.keys(all), 'node.exe'].map((n) => [n, sha256(readFileSync(join(dir, n)))]),
  )
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ sha256: hashes }))
  return dir
}

/** 작업 스케줄러 대신 launcher를 이 프로세스에서 돌린다. */
function world(onFinished: OnFinished) {
  const base = testDir()
  const root = join(base, 'daemon')
  const dataDir = join(base, 'daemon-data')
  onFinished(() => cleanup(dataDir).then(() => cleanup(base)))
  const tasks = new Map<string, string>()
  const calls: string[] = []
  const running: Promise<void>[] = []
  onFinished(async () => {
    const current = readCurrent(root)
    if (current) writeCurrent(root, { ...current, stopped: true })
    await Promise.all(running)
  })
  let failing = 0
  let onRun = () => {}
  let onCreate = () => {}
  let broken: 'name' | 'all' | undefined
  const daemonArgs = ['--port', '0', '--no-tailscale', '--binary', hostBinary]
  if (conptyDllPath) daemonArgs.push('--conpty', conptyDllPath)
  const schtasks = (args: string[]) => {
    const [verb, , name = ''] = args
    calls.push(verb!)
    const fail = () => Promise.reject(new Error('schtasks 실패'))
    if (verb === '/Query') {
      if (!args.includes('/TN')) {
        const list = ['\\Microsoft\\krill-daemon', ...[...tasks.keys()].map((t) => `\\${t}`)]
        return broken === 'all' ? fail() : Promise.resolve(list.map((t) => `"${t}","N/A","Ready"\r\n`).join(''))
      }
      return tasks.has(name) && !broken ? Promise.resolve(tasks.get(name)!) : fail()
    }
    if (verb === '/Create') {
      onCreate()
      if (failing > 0) {
        failing--
        return fail()
      }
      if (tasks.has(name) && !args.includes('/F')) return fail()
      const xml = readFileSync(args[args.indexOf('/XML') + 1]!)
      expect([...xml.subarray(0, 2)]).toEqual([0xff, 0xfe])
      tasks.set(name, xml.subarray(2).toString('utf16le'))
    }
    if (verb === '/Delete' && !tasks.delete(name)) return fail()
    if (verb === '/Run') {
      onRun()
      running.push(runLauncher({ root, dataDir, pollMs: 20, backoffMs: [20], args: daemonArgs }))
    }
    return Promise.resolve('')
  }
  const tailscaleCalls: string[][] = []
  let serving: object = {}
  const common = {
    root,
    dataDir,
    schtasks,
    tailscale: (args: string[]) => {
      tailscaleCalls.push(args)
      return Promise.resolve(args[1] === 'status' ? JSON.stringify(serving) : '')
    },
    log: () => undefined,
  }
  return {
    root,
    dataDir,
    tasks,
    calls,
    tailscaleCalls,
    running,
    /** 다음 작업 등록을 n번 실패시킨다. */
    failCreate: (n: number) => (failing = n),
    /** 예약 작업 조회를 이름으로만, 또는 전체 목록까지 실패시킨다. */
    failQuery: (what: typeof broken) => (broken = what),
    /** 작업이 launcher를 켜기 바로 전에 부른다. */
    beforeRun: (fn: () => void) => (onRun = fn),
    beforeCreate: (fn: () => void) => (onCreate = fn),
    serve: (status: object) => (serving = status),
    pack: (name: string, files: Record<string, string | Buffer> = {}) => makePack(join(base, name), files),
    install: (pack: string, hostSha256 = sha256('host')) =>
      install({ ...common, pack, hostSha256, userId: 'PC\\사용자', conhost: 'C:\\Windows\\System32\\conhost.exe' }),
    uninstall: (opts: { data?: boolean; yes?: boolean } = {}) => uninstall({ ...common, ...opts }),
  }
}

const unescape = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp);/g, (_, n: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[n]!)
const element = (xml: string, name: string) => unescape(new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)![1]!)

test('예약 작업 XML은 이 사용자로 로그인할 때와 1분마다 창 없이 launcher를 켠다', () => {
  const xml = taskXml({
    userId: 'PC\\me',
    conhost: 'C:\\Windows\\System32\\conhost.exe',
    node: 'C:\\k\\node.exe',
    launcher: 'C:\\k\\launcher.mjs',
    root: 'C:\\k',
  })
  expect(xml).toMatch(/<LogonTrigger>\s*<UserId>PC\\me<\/UserId>/)
  expect(element(xml, 'Interval')).toBe('PT1M')
  expect(element(xml, 'LogonType')).toBe('InteractiveToken')
  expect(element(xml, 'RunLevel')).toBe('LeastPrivilege')
  expect(element(xml, 'MultipleInstancesPolicy')).toBe('IgnoreNew')
  expect(element(xml, 'ExecutionTimeLimit')).toBe('PT0S')
  expect(element(xml, 'DisallowStartIfOnBatteries')).toBe('false')
  expect(element(xml, 'StopIfGoingOnBatteries')).toBe('false')
  expect(element(xml, 'Command')).toBe('C:\\Windows\\System32\\conhost.exe')
  expect(element(xml, 'Arguments')).toBe('--headless "C:\\k\\node.exe" "C:\\k\\launcher.mjs" "C:\\k"')
})

test('경로의 공백·한글·&가 XML에서 깨지지 않는다', () => {
  const root = `C:\\Users\\김 a&b's\\krill`
  const xml = taskXml({
    userId: 'PC\\김 a&b',
    conhost: 'conhost.exe',
    node: `${root}\\node.exe`,
    launcher: `${root}\\l.mjs`,
    root,
  })
  expect(element(xml, 'Arguments')).toBe(`--headless "${root}\\node.exe" "${root}\\l.mjs" "${root}"`)
  expect(element(xml, 'WorkingDirectory')).toBe(root)
  expect(element(xml, 'UserId')).toBe('PC\\김 a&b')
})

test('처음 설치하면 작업을 등록하고 데몬이 켜질 때까지 기다린다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const current = readCurrent(w.root)!
  expect(current.app).toBe(sha256(stub('a')).slice(0, 12))
  expect(await askLauncher(w.root)).toMatchObject({ ...current, ready: true })
  const at = join(w.root, 'runtime', current.runtime)
  expect(readFileSync(join(at, HOST), 'utf8')).toBe('host')
  expect(readFileSync(join(at, 'NOTICE.md'), 'utf8')).toBe('고지')
  expect(existsSync(join(at, 'daemon.mjs'))).toBe(false)
  expect(element(w.tasks.get('krill-daemon')!, 'Arguments')).toContain(join(at, 'launcher.mjs'))
  // 다시 켜 줄 예약 작업이 겹쳐 불러도 하나만 돈다.
  await runLauncher({ root: w.root, dataDir: w.dataDir })
})

test('묶음의 파일 해시가 manifest와 다르면 아무것도 바꾸지 않는다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  const pack = w.pack('p')
  writeFileSync(join(pack, 'bin/conpty/conpty.dll'), '바뀜')
  await expect(w.install(pack)).rejects.toThrow('conpty.dll')
  const missing = w.pack('q')
  const manifest = JSON.parse(readFileSync(join(missing, 'manifest.json'), 'utf8')) as {
    sha256: Record<string, string>
  }
  delete manifest.sha256['launcher.mjs']
  writeFileSync(join(missing, 'manifest.json'), JSON.stringify(manifest))
  await expect(w.install(missing)).rejects.toThrow('launcher.mjs')
  manifest.sha256['launcher.mjs'] = sha256('launcher')
  manifest.sha256['../q/NOTICE.md'] = sha256('고지')
  writeFileSync(join(missing, 'manifest.json'), JSON.stringify(manifest))
  await expect(w.install(missing)).rejects.toThrow('../q/NOTICE.md')
  expect(existsSync(w.root)).toBe(false)
  expect(w.calls).toEqual([])
})

test('호스트 해시가 정해 둔 값과 다르면 멈춘다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await expect(w.install(w.pack('p'), sha256('다른 호스트'))).rejects.toThrow('호스트')
  expect(existsSync(w.root)).toBe(false)
  expect(w.calls).toEqual([])
})

test('두 번 설치해도 등록 정보와 터미널 기록이 그대로다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  mkdirSync(join(w.dataDir, 'sessions/x'), { recursive: true })
  writeFileSync(join(w.dataDir, 'clients.json'), '[1]')
  writeFileSync(join(w.dataDir, 'sessions/x/log-0'), '기록')
  const pack = w.pack('p')
  await w.install(pack)
  const before = await askLauncher(w.root)
  await w.install(pack)
  expect(await askLauncher(w.root)).toEqual(before)
  expect(readFileSync(join(w.dataDir, 'clients.json'), 'utf8')).toBe('[1]')
  expect(readFileSync(join(w.dataDir, 'sessions/x/log-0'), 'utf8')).toBe('기록')
  expect(w.tasks.size).toBe(1)
})

test('runtime이 바뀌면 launcher도 새것으로 바꾼다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)!
  await w.install(w.pack('q', { 'daemon.mjs': stub('b'), 'launcher.mjs': 'launcher 2' }))
  const after = readCurrent(w.root)!
  expect(after.app).toBe(sha256(stub('b')).slice(0, 12))
  expect(after.runtime).not.toBe(before.runtime)
  expect(await askLauncher(w.root)).toEqual({ runtime: after.runtime, app: after.app, ready: true })
  // 앞 launcher는 끝났고 새것이 켜졌다.
  await w.running[0]
  expect(w.calls.filter((c) => c === '/Run').length).toBeGreaterThan(1)
  expect(after.stopped).toBeUndefined()
  expect(element(w.tasks.get('krill-daemon')!, 'Arguments')).toContain(after.runtime)
  // 곧 죽으면 되돌아갈 앞 버전은 다음 설치 때까지 남긴다.
  const kept = (name: string) => readdirSync(join(w.root, name)).sort()
  expect(kept('runtime')).toEqual([before.runtime, after.runtime].sort())
  expect(kept('app')).toEqual([before.app, after.app].sort())
  await w.install(w.pack('s', { 'daemon.mjs': stub('c'), 'launcher.mjs': 'launcher 3' }))
  const last = readCurrent(w.root)!
  expect(kept('runtime')).toEqual([after.runtime, last.runtime].sort())
  expect(kept('app')).toEqual([after.app, last.app].sort())
})

test('데몬 파일만 바뀌면 launcher를 끝내지 않는다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)!
  await w.install(w.pack('q', { 'daemon.mjs': stub('b') }))
  expect(readCurrent(w.root)).toMatchObject({ runtime: before.runtime, app: sha256(stub('b')).slice(0, 12) })
  expect(w.calls.filter((c) => c === '/Run')).toHaveLength(1)
})

test('바꾸다 실패하면 앞 버전을 다시 켠다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)!
  const task = w.tasks.get('krill-daemon')
  w.failCreate(1)
  await expect(w.install(w.pack('q', { 'daemon.mjs': stub('b'), 'launcher.mjs': 'launcher 2' }))).rejects.toThrow(
    'schtasks 실패',
  )
  expect(readCurrent(w.root)).toEqual(before)
  expect(w.tasks.get('krill-daemon')).toBe(task)
  await waitFor(async () => expect(await askLauncher(w.root)).toEqual({ ...before, ready: true }))
})

test('current.json이 깨졌어도 다시 설치되고 제거된다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  writeFileSync(join(w.root, 'current.json'), '{"runtime":')
  await w.install(w.pack('q', { 'daemon.mjs': stub('b'), 'launcher.mjs': 'launcher 2' }))
  expect(await askLauncher(w.root)).toMatchObject({ app: sha256(stub('b')).slice(0, 12), ready: true })
  writeFileSync(join(w.root, 'current.json'), '{"runtime":')
  await w.uninstall()
  expect(await askLauncher(w.root)).toBeUndefined()
  expect(existsSync(w.root)).toBe(false)
})

test('다시 설치한 버전이 켜지지 않으면 앞 버전으로 돌아가고 실패를 알린다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)!
  const task = w.tasks.get('krill-daemon')
  await expect(
    w.install(w.pack('q', { 'daemon.mjs': 'process.exit(1)', 'launcher.mjs': 'launcher 2' })),
  ).rejects.toThrow('켜지지 않아')
  expect(readCurrent(w.root)).toEqual(before)
  await waitFor(async () => expect(await askLauncher(w.root)).toMatchObject({ ...before, ready: true }))
  // 다음 로그인 때도 되돌아간 쪽의 launcher를 켠다.
  expect(w.tasks.get('krill-daemon')).toBe(task)
})

test('바꾸는 동안 launcher가 한동안 답하지 않아도 기다렸다가 작업까지 등록한다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  mkdirSync(w.root, { recursive: true })
  let changedAt: number | undefined
  const launcher = await holdLauncher(w.root, () => {
    const current = readCurrent(w.root)
    if (!current) return { runtime: '', app: '', ready: false }
    changedAt ??= Date.now()
    // 5초는 묻는 쪽이 한 번에 기다리는 2초를 두 번 넘긴다. 그동안은 빈 답만 준다.
    return Date.now() - changedAt < 5000 ? (undefined as unknown as LauncherStatus) : { ...current, ready: true }
  })
  onTestFinished(() => launcher!.release())
  await w.install(w.pack('p'))
  expect(element(w.tasks.get('krill-daemon')!, 'Arguments')).toContain(readCurrent(w.root)!.runtime)
  // 답하지 않는 launcher도 켜져 있는 것이라 또 켜지 않는다.
  expect(w.calls).not.toContain('/Run')
}, 20_000)

test('이름이 같은 다른 예약 작업은 덮어쓰지 않는다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  w.tasks.set('krill-daemon', '<Task>남의 작업</Task>')
  await expect(w.install(w.pack('p'))).rejects.toThrow('krill-daemon')
  expect(existsSync(w.root)).toBe(false)
  await w.uninstall()
  expect(w.tasks.get('krill-daemon')).toBe('<Task>남의 작업</Task>')
})

test('uninstall은 작업과 daemon 폴더를 지우고 자료는 남긴다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  mkdirSync(w.dataDir, { recursive: true })
  writeFileSync(join(w.dataDir, 'clients.json'), '[]')
  w.serve({ TCP: { 47810: { HTTPS: true } } })
  await w.uninstall()
  expect(w.tasks.size).toBe(0)
  expect(await askLauncher(w.root)).toBeUndefined()
  expect(existsSync(w.root)).toBe(false)
  expect(existsSync(join(w.dataDir, 'clients.json'))).toBe(true)
  // 47810을 다른 것이 쓰고 있으면 그대로 둔다.
  expect(w.tailscaleCalls).toEqual([['serve', 'status', '--json']])

  w.serve({ TCP: { 47810: { TCPForward: '127.0.0.1:47810' } } })
  await w.uninstall({ data: true })
  expect(w.tailscaleCalls.at(-1)).toEqual(['serve', '--tcp=47810', 'off'])
  expect(existsSync(w.dataDir)).toBe(false)
})

test('끝나는 동안 launcher가 한동안 답하지 않아도 기다렸다가 지운다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  mkdirSync(w.root, { recursive: true })
  let released: Promise<void> | undefined
  const launcher = await holdLauncher(w.root, () => {
    const current = readCurrent(w.root)
    if (!current?.stopped) return { runtime: '', app: '', ...current, ready: true }
    // 멈추라고 하면 묻는 쪽이 한 번에 기다리는 2초보다 길게 빈 답만 주다가 끝난다.
    released ??= new Promise<void>((r) => setTimeout(r, 3000)).then(() => launcher!.release())
    return undefined as unknown as LauncherStatus
  })
  onTestFinished(() => released ?? launcher!.release())
  await w.install(w.pack('p'))
  await w.uninstall()
  expect(released).toBeDefined()
  expect(w.tasks.size).toBe(0)
  expect(existsSync(w.root)).toBe(false)
}, 20_000)

test('daemon 폴더에 모르는 파일이 있으면 그 파일은 남긴다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  writeFileSync(join(w.root, '메모.txt'), '')
  await w.uninstall()
  expect(readdirSync(w.root)).toEqual(['메모.txt'])
})

test('열린 터미널이 있으면 --yes가 있어야 끝내고 제거한다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p', { 'daemon.mjs': daemonFile() }))
  const port = await waitFor(() => {
    const m = /127\.0\.0\.1:(\d+)/.exec(readFileSync(join(w.root, 'daemon.log'), 'utf8'))
    if (!m) throw new Error('아직 켜지지 않았다')
    return Number(m[1])
  })
  const { pid } = await (await connectTo(onTestFinished, w.dataDir, port)).create()
  await expect(w.uninstall()).rejects.toThrow(/1개.*--yes/)
  expect(isAlive(pid)).toBe(true)
  expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  await w.uninstall({ yes: true })
  await waitFor(() => expect(isAlive(pid)).toBe(false))
  expect(existsSync(w.root)).toBe(false)
  expect(existsSync(join(w.dataDir, 'sessions'))).toBe(true)
})

test('예약 작업을 조회하지 못하면 설치도 제거도 하지 않는다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  w.failQuery('all')
  await expect(w.install(w.pack('p'))).rejects.toThrow('예약 작업을 확인하지 못')
  expect(existsSync(w.root)).toBe(false)

  w.failQuery(undefined)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)
  w.calls.length = 0
  w.failQuery('all')
  await expect(w.install(w.pack('q', { 'daemon.mjs': stub('b') }))).rejects.toThrow('예약 작업을 확인하지 못')
  await expect(w.uninstall()).rejects.toThrow('예약 작업을 확인하지 못')
  expect(readCurrent(w.root)).toEqual(before)
  expect(readdirSync(join(w.root, 'app'))).toEqual([before!.app])
  expect(await askLauncher(w.root)).toMatchObject({ app: before!.app, ready: true })
  expect(new Set(w.calls)).toEqual(new Set(['/Query']))
})

test('이름으로 찾지 못해도 전체 목록에 있으면 없다고 보지 않는다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  w.failQuery('name')
  await expect(w.uninstall()).rejects.toThrow('예약 작업을 확인하지 못')
  expect(w.tasks.has('krill-daemon')).toBe(true)
  expect(await askLauncher(w.root)).toMatchObject({ ready: true })
})

/** launcher.id를 모르는 D3 launcher. stopped가 되면 끝난다. */
async function oldLauncher(w: ReturnType<typeof world>, onFinished: OnFinished) {
  const old = { runtime: 'r3', app: 'a3' }
  for (const dir of ['runtime/r3', 'app/a3']) mkdirSync(join(w.root, dir), { recursive: true })
  writeFileSync(join(w.root, 'app/a3/daemon.mjs'), stub('d3'))
  writeCurrent(w.root, old)
  const server = createServer((s) => {
    s.on('error', () => undefined)
    s.end(JSON.stringify({ ...old, ready: true }))
  })
  await new Promise<void>((r) => server.listen(endpointOf(w.root), r))
  const ended = new Promise<void>((r) => server.once('close', () => r()))
  const timer = setInterval(() => readCurrent(w.root)?.stopped && server.close(), 20)
  void ended.then(() => clearInterval(timer))
  onFinished(() => void (server.listening && server.close()))
  return { old, server }
}

test('옛 launcher가 켜진 채 설치하면 하나만 남는다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  const { server } = await oldLauncher(w, onTestFinished)
  const overlapped: boolean[] = []
  w.beforeRun(() => {
    overlapped.push(server.listening)
    launcherId(w.root)
  })
  const startedAt = Date.now()
  await w.install(w.pack('p'))
  expect(Date.now() - startedAt).toBeLessThan(30_000)
  expect(overlapped).toEqual([false])
  expect(await askLauncher(w.root)).toMatchObject({ app: sha256(stub('a')).slice(0, 12), ready: true })
  await w.uninstall()
  expect(existsSync(w.root)).toBe(false)
})

test('옛 launcher로 되돌릴 때는 새 launcher를 끝내고 launcher.id를 지운다', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  const { old } = await oldLauncher(w, onTestFinished)
  const had: boolean[] = []
  w.beforeRun(() => {
    had.push(existsSync(join(w.root, 'launcher.id')))
    launcherId(w.root)
  })
  await expect(w.install(w.pack('p', { 'daemon.mjs': 'process.exit(1)' }))).rejects.toThrow('켜지지 않아')
  // 지우지 않으면 옛 launcher에 새 이름으로 물어 꺼진 것으로 본다.
  expect(had).toEqual([false, false])
  expect(readCurrent(w.root)).toEqual(old)
  await waitFor(async () => expect(await askLauncher(w.root)).toEqual({ ...old, ready: true }))
})

// 다른 시험이 건 신호 처리기를 세지 않게 따로 돌린다.
test(
  'launcher를 바꾸는 동안에는 되살릴 수 있게 적고, 중단 신호를 받아도 끝까지 한다',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    const before = readCurrent(w.root)!
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
    const counts = () => signals.map((s) => process.listenerCount(s))
    const idle = counts()
    const during: unknown[] = []
    w.beforeCreate(() => during.push([readCurrent(w.root), counts()]))
    await w.install(w.pack('q', { 'launcher.mjs': 'launcher 2' }))
    // 작업이 새 launcher를 가리키기 전에 멈추지 않으면 launcher가 둘이 된다.
    expect(during).toEqual([[{ ...before, stopped: true, replacing: expect.any(Number) }, idle.map((n) => n + 1)]])
    expect(counts()).toEqual(idle)
    const after = readCurrent(w.root)!
    expect(after.stopped).toBeUndefined()
    expect(after).not.toHaveProperty('replacing')
  },
)

test('깨진 설정을 복구할 launcher가 늦게 응답해도 멈춤을 기록한다', async ({ onTestFinished }) => {
  const root = testDir()
  mkdirSync(root)
  onTestFinished(() => cleanup(root))
  writeFileSync(join(root, 'current.json'), '{')
  let first = true
  await stopLauncher(root, async () => {
    if (!first) return false
    first = false
    const hold = await holdLauncher(root, () => ({ runtime: 'r', app: 'a', ready: true }))
    onTestFinished(async () => {
      await hold?.release()
    })
    return true
  })
  expect(readCurrent(root)).toMatchObject({ runtime: 'r', app: 'a', stopped: true })
})
