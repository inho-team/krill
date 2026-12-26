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

/** A fake daemon that sends ready as soon as it starts. */
const stub = (name: string) => `// ${name}
process.on('message', () => process.exit(0))
process.on('disconnect', () => process.exit(0))
process.send({ type: 'ready' })
`

/** Creates a folder like an unpacked bundle. */
function makePack(dir: string, files: Record<string, string | Buffer>) {
  const all: Record<string, string | Buffer> = {
    'launcher.mjs': 'launcher',
    'daemon.mjs': stub('a'),
    [HOST]: 'host',
    'bin/conpty/conpty.dll': 'dll',
    'bin/conpty/OpenConsole.exe': 'console',
    'NOTICE.md': 'notice',
    ...files,
  }
  for (const [name, data] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), data)
  }
  // The launcher actually runs it.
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

/** Runs the launcher in this process instead of Task Scheduler. */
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
    const fail = () => Promise.reject(new Error('schtasks failed'))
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
    /** Makes the next n task registrations fail. */
    failCreate: (n: number) => (failing = n),
    /** Makes scheduled task lookups fail, either only by name or for the full list too. */
    failQuery: (what: typeof broken) => (broken = what),
    /** Called just before the task starts the launcher. */
    beforeRun: (fn: () => void) => (onRun = fn),
    beforeCreate: (fn: () => void) => (onCreate = fn),
    serve: (status: object) => (serving = status),
    pack: (name: string, files: Record<string, string | Buffer> = {}) => makePack(join(base, name), files),
    install: (pack: string, hostSha256 = sha256('host')) =>
      install({ ...common, pack, hostSha256, userId: 'PC\\user', conhost: 'C:\\Windows\\System32\\conhost.exe' }),
    uninstall: (opts: { data?: boolean; yes?: boolean } = {}) => uninstall({ ...common, ...opts }),
  }
}

const unescape = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp);/g, (_, n: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[n]!)
const element = (xml: string, name: string) => unescape(new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)![1]!)

test('the scheduled task XML starts the launcher without a window when this user logs in and every minute', () => {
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

test('spaces, Korean characters and & in paths survive in the XML', () => {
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

test('a first install registers the task and waits until the daemon is running', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const current = readCurrent(w.root)!
  expect(current.app).toBe(sha256(stub('a')).slice(0, 12))
  expect(await askLauncher(w.root)).toMatchObject({ ...current, ready: true })
  const at = join(w.root, 'runtime', current.runtime)
  expect(readFileSync(join(at, HOST), 'utf8')).toBe('host')
  expect(readFileSync(join(at, 'NOTICE.md'), 'utf8')).toBe('notice')
  expect(existsSync(join(at, 'daemon.mjs'))).toBe(false)
  expect(element(w.tasks.get('krill-daemon')!, 'Arguments')).toContain(join(at, 'launcher.mjs'))
  // Even if the scheduled task that restarts it is called repeatedly, only one runs.
  await runLauncher({ root: w.root, dataDir: w.dataDir })
})

test('changes nothing if the hash of a bundled file differs from the manifest', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  const pack = w.pack('p')
  writeFileSync(join(pack, 'bin/conpty/conpty.dll'), 'changed')
  await expect(w.install(pack)).rejects.toThrow('conpty.dll')
  const missing = w.pack('q')
  const manifest = JSON.parse(readFileSync(join(missing, 'manifest.json'), 'utf8')) as {
    sha256: Record<string, string>
  }
  delete manifest.sha256['launcher.mjs']
  writeFileSync(join(missing, 'manifest.json'), JSON.stringify(manifest))
  await expect(w.install(missing)).rejects.toThrow('launcher.mjs')
  manifest.sha256['launcher.mjs'] = sha256('launcher')
  manifest.sha256['../q/NOTICE.md'] = sha256('notice')
  writeFileSync(join(missing, 'manifest.json'), JSON.stringify(manifest))
  await expect(w.install(missing)).rejects.toThrow('../q/NOTICE.md')
  expect(existsSync(w.root)).toBe(false)
  expect(w.calls).toEqual([])
})

test('stops if the host hash differs from the pinned value', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await expect(w.install(w.pack('p'), sha256('another host'))).rejects.toThrow('verified terminal host')
  expect(existsSync(w.root)).toBe(false)
  expect(w.calls).toEqual([])
})

test('installing twice keeps registrations and terminal records', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  mkdirSync(join(w.dataDir, 'sessions/x'), { recursive: true })
  writeFileSync(join(w.dataDir, 'clients.json'), '[1]')
  writeFileSync(join(w.dataDir, 'sessions/x/log-0'), 'record')
  const pack = w.pack('p')
  await w.install(pack)
  const before = await askLauncher(w.root)
  await w.install(pack)
  expect(await askLauncher(w.root)).toEqual(before)
  expect(readFileSync(join(w.dataDir, 'clients.json'), 'utf8')).toBe('[1]')
  expect(readFileSync(join(w.dataDir, 'sessions/x/log-0'), 'utf8')).toBe('record')
  expect(w.tasks.size).toBe(1)
})

test('when the runtime changes, the launcher is replaced too', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)!
  await w.install(w.pack('q', { 'daemon.mjs': stub('b'), 'launcher.mjs': 'launcher 2' }))
  const after = readCurrent(w.root)!
  expect(after.app).toBe(sha256(stub('b')).slice(0, 12))
  expect(after.runtime).not.toBe(before.runtime)
  expect(await askLauncher(w.root)).toEqual({ runtime: after.runtime, app: after.app, ready: true })
  // The previous launcher ended and the new one is running.
  await w.running[0]
  expect(w.calls.filter((c) => c === '/Run').length).toBeGreaterThan(1)
  expect(after.stopped).toBeUndefined()
  expect(element(w.tasks.get('krill-daemon')!, 'Arguments')).toContain(after.runtime)
  // The previous version to go back to on an early death is kept until the next install.
  const kept = (name: string) => readdirSync(join(w.root, name)).sort()
  expect(kept('runtime')).toEqual([before.runtime, after.runtime].sort())
  expect(kept('app')).toEqual([before.app, after.app].sort())
  await w.install(w.pack('s', { 'daemon.mjs': stub('c'), 'launcher.mjs': 'launcher 3' }))
  const last = readCurrent(w.root)!
  expect(kept('runtime')).toEqual([after.runtime, last.runtime].sort())
  expect(kept('app')).toEqual([after.app, last.app].sort())
})

test('if only the daemon file changed, the launcher is not ended', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)!
  await w.install(w.pack('q', { 'daemon.mjs': stub('b') }))
  expect(readCurrent(w.root)).toMatchObject({ runtime: before.runtime, app: sha256(stub('b')).slice(0, 12) })
  expect(w.calls.filter((c) => c === '/Run')).toHaveLength(1)
})

test('starts the previous version again if the replacement fails', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)!
  const task = w.tasks.get('krill-daemon')
  w.failCreate(1)
  await expect(w.install(w.pack('q', { 'daemon.mjs': stub('b'), 'launcher.mjs': 'launcher 2' }))).rejects.toThrow(
    'schtasks failed',
  )
  expect(readCurrent(w.root)).toEqual(before)
  expect(w.tasks.get('krill-daemon')).toBe(task)
  await waitFor(async () => expect(await askLauncher(w.root)).toEqual({ ...before, ready: true }))
})

test('can be reinstalled and removed even if current.json is corrupt', async ({ onTestFinished }) => {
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

test('if the reinstalled version does not start, goes back to the previous version and reports the failure', async ({
  onTestFinished,
}) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)!
  const task = w.tasks.get('krill-daemon')
  await expect(
    w.install(w.pack('q', { 'daemon.mjs': 'process.exit(1)', 'launcher.mjs': 'launcher 2' })),
  ).rejects.toThrow('did not start')
  expect(readCurrent(w.root)).toEqual(before)
  await waitFor(async () => expect(await askLauncher(w.root)).toMatchObject({ ...before, ready: true }))
  // At the next login too, the launcher of the restored version starts.
  expect(w.tasks.get('krill-daemon')).toBe(task)
})

test('waits even if the launcher does not answer for a while during the replacement, and registers the task', async ({
  onTestFinished,
}) => {
  const w = world(onTestFinished)
  mkdirSync(w.root, { recursive: true })
  let changedAt: number | undefined
  const launcher = await holdLauncher(w.root, () => {
    const current = readCurrent(w.root)
    if (!current) return { runtime: '', app: '', ready: false }
    changedAt ??= Date.now()
    // 5 seconds is more than twice the 2 seconds the asking side waits at a time. Only empty replies are given meanwhile.
    return Date.now() - changedAt < 5000 ? (undefined as unknown as LauncherStatus) : { ...current, ready: true }
  })
  onTestFinished(() => launcher!.release())
  await w.install(w.pack('p'))
  expect(element(w.tasks.get('krill-daemon')!, 'Arguments')).toContain(readCurrent(w.root)!.runtime)
  // A launcher that does not answer is still running, so another one is not started.
  expect(w.calls).not.toContain('/Run')
}, 20_000)

test('does not overwrite another scheduled task with the same name', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  w.tasks.set('krill-daemon', "<Task>someone else's task</Task>")
  await expect(w.install(w.pack('p'))).rejects.toThrow('krill-daemon')
  expect(existsSync(w.root)).toBe(false)
  await w.uninstall()
  expect(w.tasks.get('krill-daemon')).toBe("<Task>someone else's task</Task>")
})

test('uninstall deletes the task and the daemon folder and keeps the data', async ({ onTestFinished }) => {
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
  // If something else is using 47810, leave it as it is.
  expect(w.tailscaleCalls).toEqual([['serve', 'status', '--json']])

  w.serve({ TCP: { 47810: { TCPForward: '127.0.0.1:47810' } } })
  await w.uninstall({ data: true })
  expect(w.tailscaleCalls.at(-1)).toEqual(['serve', '--tcp=47810', 'off'])
  expect(existsSync(w.dataDir)).toBe(false)
})

test('waits and then deletes even if the launcher does not answer for a while as it ends', async ({
  onTestFinished,
}) => {
  const w = world(onTestFinished)
  mkdirSync(w.root, { recursive: true })
  let released: Promise<void> | undefined
  const launcher = await holdLauncher(w.root, () => {
    const current = readCurrent(w.root)
    if (!current?.stopped) return { runtime: '', app: '', ...current, ready: true }
    // When told to stop, gives only empty replies for longer than the 2 seconds the asking side waits at a time, then ends.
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

test('keeps unknown files in the daemon folder', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  writeFileSync(join(w.root, 'notes.txt'), '')
  await w.uninstall()
  expect(readdirSync(w.root)).toEqual(['notes.txt'])
})

test('with open terminals, --yes is needed to end them and uninstall', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p', { 'daemon.mjs': daemonFile() }))
  const port = await waitFor(() => {
    const m = /127\.0\.0\.1:(\d+)/.exec(readFileSync(join(w.root, 'daemon.log'), 'utf8'))
    if (!m) throw new Error('Not running yet')
    return Number(m[1])
  })
  const { pid } = await (await connectTo(onTestFinished, w.dataDir, port)).create()
  await expect(w.uninstall()).rejects.toThrow(/open terminals: 1\..*--yes/)
  expect(isAlive(pid)).toBe(true)
  expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  await w.uninstall({ yes: true })
  await waitFor(() => expect(isAlive(pid)).toBe(false))
  expect(existsSync(w.root)).toBe(false)
  expect(existsSync(join(w.dataDir, 'sessions'))).toBe(true)
})

test('neither installs nor uninstalls if the scheduled tasks cannot be queried', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  w.failQuery('all')
  await expect(w.install(w.pack('p'))).rejects.toThrow('Could not check the scheduled tasks')
  expect(existsSync(w.root)).toBe(false)

  w.failQuery(undefined)
  await w.install(w.pack('p'))
  const before = readCurrent(w.root)
  w.calls.length = 0
  w.failQuery('all')
  await expect(w.install(w.pack('q', { 'daemon.mjs': stub('b') }))).rejects.toThrow(
    'Could not check the scheduled tasks',
  )
  await expect(w.uninstall()).rejects.toThrow('Could not check the scheduled tasks')
  expect(readCurrent(w.root)).toEqual(before)
  expect(readdirSync(join(w.root, 'app'))).toEqual([before!.app])
  expect(await askLauncher(w.root)).toMatchObject({ app: before!.app, ready: true })
  expect(new Set(w.calls)).toEqual(new Set(['/Query']))
})

test('a task not found by name but present in the full list is not treated as missing', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  await w.install(w.pack('p'))
  w.failQuery('name')
  await expect(w.uninstall()).rejects.toThrow('Could not check the scheduled tasks')
  expect(w.tasks.has('krill-daemon')).toBe(true)
  expect(await askLauncher(w.root)).toMatchObject({ ready: true })
})

/** A D3 launcher that does not know launcher.id. Ends once stopped is set. */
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

test('installing while an old launcher runs leaves only one', async ({ onTestFinished }) => {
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

test('rolling back to an old launcher ends the new launcher and deletes launcher.id', async ({ onTestFinished }) => {
  const w = world(onTestFinished)
  const { old } = await oldLauncher(w, onTestFinished)
  const had: boolean[] = []
  w.beforeRun(() => {
    had.push(existsSync(join(w.root, 'launcher.id')))
    launcherId(w.root)
  })
  await expect(w.install(w.pack('p', { 'daemon.mjs': 'process.exit(1)' }))).rejects.toThrow('did not start')
  // If it is not deleted, the old launcher is asked under the new name and looks off.
  expect(had).toEqual([false, false])
  expect(readCurrent(w.root)).toEqual(old)
  await waitFor(async () => expect(await askLauncher(w.root)).toEqual({ ...old, ready: true }))
})

// Run separately so signal handlers set by other tests are not counted.
test(
  'while replacing the launcher, writes state that allows recovery and finishes even if it receives a stop signal',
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
    // If it does not stop before the task points to the new launcher, there will be two launchers.
    expect(during).toEqual([[{ ...before, stopped: true, replacing: expect.any(Number) }, idle.map((n) => n + 1)]])
    expect(counts()).toEqual(idle)
    const after = readCurrent(w.root)!
    expect(after.stopped).toBeUndefined()
    expect(after).not.toHaveProperty('replacing')
  },
)

test('records the stop even if the launcher that will repair a corrupt configuration responds late', async ({
  onTestFinished,
}) => {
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
