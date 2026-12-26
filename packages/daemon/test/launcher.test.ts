import { fork } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { readCurrent, writeCurrent } from '../src/install/current.js'
import { runLauncher } from '../src/install/launcher.js'
import { endpointOf, holdLauncher, launcherId } from '../src/install/launcher-status.js'
import { logFile } from '../src/install/log-file.js'
import { cleanup, conptyDllPath, hostBinary, sleep, isAlive, testDir, waitFor } from './helpers.js'
import { daemonFile, installed } from './installed.js'

type OnFinished = (fn: () => Promise<void> | void) => void

const READY = `process.send({ type: 'ready' })`
const DIE = `process.exit(1)`
const READY_THEN_DIE = `process.send({ type: 'ready' }, () => process.exit(1))`
const HANG = `setInterval(() => {}, 1e6)`

/** Sets up fake daemons that record starts and exits, and runs the launcher in this process. */
function setup(onFinished: OnFinished, apps: Record<string, string>) {
  const root = testDir()
  const dataDir = join(root, 'data')
  onFinished(() => cleanup(root))
  const file = join(root, 'starts.txt')
  for (const [id, body] of Object.entries(apps)) {
    mkdirSync(join(root, 'app', id), { recursive: true })
    writeFileSync(
      join(root, 'app', id, 'daemon.mjs'),
      `import { appendFileSync } from 'node:fs'
const say = (s) => appendFileSync(${JSON.stringify(file)}, s + '\\n')
say('${id}')
process.on('message', (m) => { if (m.type === 'stop') { say('${id} clean exit'); process.exit(0) } })
process.on('disconnect', () => process.exit(0))
${body}
`,
    )
  }
  const starts = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [])
  const launch = (over: { healthyMs?: number; backoffMs?: number[] } = {}) => {
    const done = runLauncher({
      root,
      dataDir,
      healthyMs: 20_000,
      pollMs: 20,
      backoffMs: [20],
      ...over,
    })
    onFinished(async () => {
      writeCurrent(root, { runtime: 'r', app: 'a', stopped: true })
      await done
    })
    return done
  }
  const log = () => readFileSync(join(root, 'daemon.log'), 'utf8')
  return { root, starts, launch, log }
}

test('restarts the daemon if it dies', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY_THEN_DIE })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch()
  await waitFor(() => expect(starts().slice(0, 2)).toEqual(['a', 'a']))
})

test('when current.json changes, asks the daemon to stop and then starts the new version', async ({
  onTestFinished,
}) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: READY })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch({ healthyMs: 5000 })
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  await waitFor(() => expect(starts()).toEqual(['a', 'a clean exit', 'b']))
  expect(readCurrent(root)?.previous).toBe('a')
  // A version that has run well for a while counts as verified.
  await waitFor(() => expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'b' }))
})

test('if the new version dies before sending ready, rolls back to the previous version', async ({ onTestFinished }) => {
  const { root, starts, launch, log } = setup(onTestFinished, { a: READY, b: DIE })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r2', app: 'b', previous: 'a' })
  await waitFor(() => expect(starts()).toEqual(['a', 'a clean exit', 'b', 'a']))
  // The runtime that changed along with it also goes back to the one that worked.
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
  expect(log()).toContain('Rolling back')
})

test('a version that changed during startup also rolls back to the original runtime', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: `setTimeout(() => ${READY}, 1000)`, b: DIE })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r2', app: 'b', previous: 'a' })
  await waitFor(() => expect(starts()).toEqual(['a', 'a clean exit', 'b', 'a']))
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})

test('a launcher that just started also rolls back to the runtime of the previous version', async ({
  onTestFinished,
}) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: DIE })
  writeCurrent(root, { runtime: 'r2', app: 'b', previous: 'a', previousRuntime: 'r1' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['b', 'a']))
  expect(readCurrent(root)).toEqual({ runtime: 'r1', app: 'a' })
})

test('after running well for a while, forgets both the version and the runtime to go back to', async ({
  onTestFinished,
}) => {
  const { root, launch } = setup(onTestFinished, { b: READY })
  writeCurrent(root, { runtime: 'r2', app: 'b', previous: 'a', previousRuntime: 'r1' })
  void launch({ healthyMs: 2000 })
  await waitFor(() => expect(readCurrent(root)).toEqual({ runtime: 'r2', app: 'b' }))
})

test('rolls back if the new version does not send ready in time', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: HANG })
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  void launch({ healthyMs: 1500 })
  await waitFor(() => expect(starts().at(-1)).toBe('a'))
  expect(starts()[0]).toBe('b')
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})

test('rolls back even if the files of the new version are missing', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY })
  writeCurrent(root, { runtime: 'r', app: 'none', previous: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
})

test('with no version to go back to, keeps restarting at growing intervals', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: DIE })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  const at: number[] = []
  void launch({ backoffMs: [10, 600, 1200] })
  await waitFor(() => {
    while (at.length < starts().length) at.push(Date.now())
    expect(at.length).toBeGreaterThanOrEqual(4)
  })
  expect(at[2]! - at[1]!).toBeGreaterThan(500)
  expect(at[3]! - at[2]!).toBeGreaterThan(1100)
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})

test('rolls back even if the new version dies right after sending ready', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: READY_THEN_DIE })
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['b', 'a']))
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})

test('a version that ran well for a while is not rolled back if it dies later', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: `${READY}; setTimeout(() => ${DIE}, 8000)` })
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  void launch({ healthyMs: 5000 })
  await waitFor(() => expect(starts()).toEqual(['b', 'b']))
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'b' })
})

test('keeps the current daemon as it is if current.json becomes corrupt', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: READY })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  for (const bad of ['{"runtime":"r","app":', '{"runtime":"r","app":"../b"}', '[]', 'null']) {
    writeFileSync(join(root, 'current.json'), bad)
    expect(readCurrent(root)).toBeUndefined()
    await sleep(100)
  }
  expect(starts()).toEqual(['a'])
  writeCurrent(root, { runtime: 'r', app: 'b' })
  await waitFor(() => expect(starts().at(-1)).toBe('b'))
})

test('when stopped is set, closes the daemon and ends', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  const done = launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r', app: 'a', stopped: true })
  await done
  expect(starts()).toEqual(['a', 'a clean exit'])
  // Called again while stopped, it does not start (the scheduled task calls it every minute).
  await launch()
  expect(starts()).toHaveLength(2)
})

test('when the log file exceeds 1 MB, keeps only one old file and starts a new one', ({ onTestFinished }) => {
  const dir = testDir()
  mkdirSync(dir)
  onTestFinished(() => cleanup(dir))
  const path = join(dir, 'daemon.log')
  const chunk = 'x'.repeat(300_000)
  const log = logFile(path)
  for (let i = 0; i < 12; i++) log(`${i}${chunk}\n`)
  for (const p of [path, `${path}.1`]) expect(statSync(p).size).toBeLessThanOrEqual(1_048_576)
  expect(existsSync(`${path}.2`)).toBe(false)
  expect(readFileSync(path, 'utf8')).toContain(`11${chunk}`)
  // Continues in the same file after a restart.
  logFile(path)('next\n')
  expect(readFileSync(path, 'utf8')).toContain(`11${chunk}\nnext`)
})

test('if the launcher is killed, the daemon closes on its own, and starting again attaches to the same shell', async ({
  onTestFinished,
}) => {
  const krill = installed(onTestFinished)
  const kill = krill.launch()
  const first = await krill.port(1)
  const { id, pid } = await (await krill.connect(first)).create()
  await kill()
  await waitFor(() => expect(fetch(`http://127.0.0.1:${first}/`)).rejects.toThrow())
  expect(isAlive(pid)).toBe(true)

  krill.launch()
  const { hello } = await krill.connect(await krill.port(2))
  expect(hello.sessions.map((s) => [s.id, s.pid, s.alive])).toEqual([[id, pid, true]])
})

test('logs write the user folder as ~', ({ onTestFinished }) => {
  const dir = testDir()
  mkdirSync(dir)
  onTestFinished(() => cleanup(dir))
  const written = (home: string, text: string | Buffer) => {
    const path = join(dir, `${Math.random()}.log`)
    logFile(path, home)(text)
    return readFileSync(path, 'utf8')
  }
  const home = 'C:\\Users\\홍 길동'
  expect(written(home, `a ${home}\\x end`)).toBe('a ~\\x end')
  expect(written(home, Buffer.from('c:\\USERS\\홍 길동\\x'))).toBe('~\\x')
  expect(written(home, JSON.stringify({ p: `${home}\\x` }))).toBe('{"p":"~\\\\x"}')
  expect(written(home, 'at file:///C:/Users/%ED%99%8D%20%EA%B8%B8%EB%8F%99/x:1')).toBe('at file:///~/x:1')
  expect(written('/home/a.b/', '/home/a.b/x /home/aXb/x')).toBe('~/x /home/aXb/x')
  // If the user folder is missing or is the root, leave the text as it is.
  for (const none of ['', '/', 'C:\\']) expect(written(none, 'C:\\x /y')).toBe('C:\\x /y')
  // Chunks cut in the middle of a character are not damaged either.
  const half = join(dir, 'half.log')
  const log = logFile(half, home)
  const bytes = Buffer.from('가')
  log(bytes.subarray(0, 1))
  log(bytes.subarray(1))
  expect(readFileSync(half, 'utf8')).toBe('가')
})

test('a daemon that does not close after losing IPC with the launcher ends on its own at the time limit', async ({
  onTestFinished,
}) => {
  const krill = installed(onTestFinished)
  const file = join(krill.root, 'app', 'a', 'daemon.mjs')
  writeFileSync(
    file,
    `import stuckHttp from 'node:http'
stuckHttp.Server.prototype.close = function () { return this }
${daemonFile().toString('utf8')}`,
  )
  // Killing the launcher and recovering the shell are tested separately. Here only IPC is cut to check the exit timer.
  const args = ['serve', '--dir', krill.dataDir, '--port', '0', '--no-tailscale', '--binary', hostBinary]
  if (conptyDllPath) args.push('--conpty', conptyDllPath)
  const child = fork(file, args, { execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const exited = once(child, 'exit')
  onTestFinished(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  })
  const [ready] = await Promise.race([once(child, 'message'), exited])
  expect(ready).toEqual({ type: 'ready' })
  const start = performance.now()
  child.disconnect()
  await waitFor(() => expect(child.exitCode).toBe(1), 13_000)
  expect(performance.now() - start).toBeGreaterThanOrEqual(8500)
})

test('with launcher.id, the pipe name is not determined by the folder alone', ({ onTestFinished }) => {
  const root = testDir()
  mkdirSync(root)
  onTestFinished(() => cleanup(root))
  const hash = createHash('sha256').update(resolve(root).toLowerCase()).digest('hex').slice(0, 12)
  const d3 = `\\\\.\\pipe\\krill-launcher-${hash}`
  expect(endpointOf(root, 'win32')).toBe(d3)
  expect(endpointOf(root, 'darwin')).toBe(join(resolve(root), 'l.sock'))
  const names = ['1'.repeat(32), '2'.repeat(32)].map((id) => {
    writeFileSync(join(root, 'launcher.id'), id)
    expect(endpointOf(root, 'darwin')).toBe(join(resolve(root), 'l.sock'))
    return endpointOf(root, 'win32')
  })
  expect(new Set([d3, ...names]).size).toBe(3)
  // A partly written file counts as missing.
  writeFileSync(join(root, 'launcher.id'), '')
  expect(endpointOf(root, 'win32')).toBe(d3)
})

test('the launcher creates launcher.id only once and keeps using it after a restart', async ({ onTestFinished }) => {
  const root = testDir()
  mkdirSync(root)
  onTestFinished(() => cleanup(root))
  const file = join(root, 'launcher.id')
  const status = () => ({ runtime: 'r', app: 'a', ready: true })
  if (process.platform === 'win32') {
    await (await holdLauncher(root, status))!.release()
    expect(existsSync(file)).toBe(true)
  }
  const id = launcherId(root)
  expect(id).toMatch(/^[0-9a-f]{32}$/)
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  await (await holdLauncher(root, status))!.release()
  expect(launcherId(root)).toBe(id)
  expect(readFileSync(file, 'utf8')).toBe(id)
  writeFileSync(file, '')
  expect(launcherId(root)).toMatch(/^[0-9a-f]{32}$/)
  expect(readFileSync(file, 'utf8')).toBe(launcherId(root))
})

test('a stopped left by an interrupted replacement is cleared at the next start', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY + '\n' + HANG })
  const stopped = { runtime: 'r', app: 'a', stopped: true }
  // Does not start if the user stopped it or it is being replaced now. The name to ask under does not change either.
  for (const current of [stopped, { ...stopped, replacing: Date.now() }]) {
    writeCurrent(root, current)
    await launch()
    expect(starts()).toEqual([])
    expect(readCurrent(root)).toEqual(current)
    expect(existsSync(join(root, 'launcher.id'))).toBe(false)
  }
  writeCurrent(root, { ...stopped, replacing: Date.now() - 121_000 })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})
