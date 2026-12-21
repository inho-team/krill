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

/** 시작과 종료를 적는 가짜 데몬을 두고 launcher를 이 프로세스에서 돌린다. */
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
process.on('message', (m) => { if (m.type === 'stop') { say('${id} 정상 종료'); process.exit(0) } })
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

test('데몬이 죽으면 다시 켠다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY_THEN_DIE })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch()
  await waitFor(() => expect(starts().slice(0, 2)).toEqual(['a', 'a']))
})

test('current.json이 바뀌면 멈추라고 한 뒤 새 버전을 켠다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: READY })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch({ healthyMs: 5000 })
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  await waitFor(() => expect(starts()).toEqual(['a', 'a 정상 종료', 'b']))
  expect(readCurrent(root)?.previous).toBe('a')
  // 한동안 잘 돌면 검증이 끝난 버전이다.
  await waitFor(() => expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'b' }))
})

test('새 버전이 ready를 보내기 전에 죽으면 앞 버전으로 되돌린다', async ({ onTestFinished }) => {
  const { root, starts, launch, log } = setup(onTestFinished, { a: READY, b: DIE })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r2', app: 'b', previous: 'a' })
  await waitFor(() => expect(starts()).toEqual(['a', 'a 정상 종료', 'b', 'a']))
  // 함께 바뀐 runtime도 잘 돌던 것으로 돌아간다.
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
  expect(log()).toContain('되돌린다')
})

test('켜지는 중에 바뀐 버전도 원래 runtime으로 되돌린다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: `setTimeout(() => ${READY}, 1000)`, b: DIE })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r2', app: 'b', previous: 'a' })
  await waitFor(() => expect(starts()).toEqual(['a', 'a 정상 종료', 'b', 'a']))
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})

test('막 켜진 launcher도 앞 버전의 runtime으로 되돌린다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: DIE })
  writeCurrent(root, { runtime: 'r2', app: 'b', previous: 'a', previousRuntime: 'r1' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['b', 'a']))
  expect(readCurrent(root)).toEqual({ runtime: 'r1', app: 'a' })
})

test('한동안 잘 돌면 되돌아갈 버전과 runtime을 함께 잊는다', async ({ onTestFinished }) => {
  const { root, launch } = setup(onTestFinished, { b: READY })
  writeCurrent(root, { runtime: 'r2', app: 'b', previous: 'a', previousRuntime: 'r1' })
  void launch({ healthyMs: 2000 })
  await waitFor(() => expect(readCurrent(root)).toEqual({ runtime: 'r2', app: 'b' }))
})

test('새 버전이 제한 시간 안에 ready를 보내지 않으면 되돌린다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: HANG })
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  void launch({ healthyMs: 1500 })
  await waitFor(() => expect(starts().at(-1)).toBe('a'))
  expect(starts()[0]).toBe('b')
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})

test('새 버전의 파일이 없어도 되돌린다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY })
  writeCurrent(root, { runtime: 'r', app: 'none', previous: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
})

test('되돌릴 버전이 없으면 간격을 늘리며 계속 다시 켠다', async ({ onTestFinished }) => {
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

test('새 버전이 ready를 보낸 직후에 죽어도 되돌린다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: READY_THEN_DIE })
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  void launch()
  await waitFor(() => expect(starts()).toEqual(['b', 'a']))
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'a' })
})

test('한동안 잘 돈 버전은 나중에 죽어도 되돌리지 않는다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: `${READY}; setTimeout(() => ${DIE}, 8000)` })
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  void launch({ healthyMs: 5000 })
  await waitFor(() => expect(starts()).toEqual(['b', 'b']))
  expect(readCurrent(root)).toEqual({ runtime: 'r', app: 'b' })
})

test('current.json이 깨지면 지금 데몬을 그대로 둔다', async ({ onTestFinished }) => {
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

test('stopped가 되면 데몬을 닫고 끝난다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY })
  writeCurrent(root, { runtime: 'r', app: 'a' })
  const done = launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r', app: 'a', stopped: true })
  await done
  expect(starts()).toEqual(['a', 'a 정상 종료'])
  // 멈춘 채로 다시 불려도 켜지 않는다(예약 작업이 1분마다 부른다).
  await launch()
  expect(starts()).toHaveLength(2)
})

test('기록 파일은 1MB를 넘으면 하나만 남기고 새로 쓴다', ({ onTestFinished }) => {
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
  // 다시 켜도 이어서 쓴다.
  logFile(path)('다음\n')
  expect(readFileSync(path, 'utf8')).toContain(`11${chunk}\n다음`)
})

test('launcher가 강제로 끝나면 데몬도 스스로 닫고, 다시 켜면 같은 셸에 붙는다', async ({ onTestFinished }) => {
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

test('기록에는 사용자 폴더를 ~로 적는다', ({ onTestFinished }) => {
  const dir = testDir()
  mkdirSync(dir)
  onTestFinished(() => cleanup(dir))
  const written = (home: string, text: string | Buffer) => {
    const path = join(dir, `${Math.random()}.log`)
    logFile(path, home)(text)
    return readFileSync(path, 'utf8')
  }
  const home = 'C:\\Users\\홍 길동'
  expect(written(home, `a ${home}\\x 끝`)).toBe('a ~\\x 끝')
  expect(written(home, Buffer.from('c:\\USERS\\홍 길동\\x'))).toBe('~\\x')
  expect(written(home, JSON.stringify({ p: `${home}\\x` }))).toBe('{"p":"~\\\\x"}')
  expect(written(home, 'at file:///C:/Users/%ED%99%8D%20%EA%B8%B8%EB%8F%99/x:1')).toBe('at file:///~/x:1')
  expect(written('/home/a.b/', '/home/a.b/x /home/aXb/x')).toBe('~/x /home/aXb/x')
  // 사용자 폴더가 없거나 맨 위면 그대로 둔다.
  for (const none of ['', '/', 'C:\\']) expect(written(none, 'C:\\x /y')).toBe('C:\\x /y')
  // 글자 중간에서 끊긴 조각도 망가뜨리지 않는다.
  const half = join(dir, 'half.log')
  const log = logFile(half, home)
  const bytes = Buffer.from('가')
  log(bytes.subarray(0, 1))
  log(bytes.subarray(1))
  expect(readFileSync(half, 'utf8')).toBe('가')
})

test('launcher와 IPC가 끊긴 뒤 닫히지 않는 데몬은 제한 시간에 스스로 끝난다', async ({ onTestFinished }) => {
  const krill = installed(onTestFinished)
  const file = join(krill.root, 'app', 'a', 'daemon.mjs')
  writeFileSync(
    file,
    `import stuckHttp from 'node:http'
stuckHttp.Server.prototype.close = function () { return this }
${daemonFile().toString('utf8')}`,
  )
  // launcher 강제 종료와 셸 복구는 별도로 검증한다. 여기서는 IPC만 끊어 종료 타이머를 확인한다.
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
  await expect.poll(() => child.exitCode, { timeout: 13_000 }).toBe(1)
  expect(performance.now() - start).toBeGreaterThanOrEqual(8500)
})

test('launcher.id가 있으면 파이프 이름이 폴더만으로 정해지지 않는다', ({ onTestFinished }) => {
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
  // 쓰다 만 파일은 없는 것으로 본다.
  writeFileSync(join(root, 'launcher.id'), '')
  expect(endpointOf(root, 'win32')).toBe(d3)
})

test('launcher는 launcher.id를 한 번만 만들고 다시 켜도 그대로 쓴다', async ({ onTestFinished }) => {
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

test('바꾸다 중단된 채 남은 stopped는 다음에 켜질 때 푼다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY + '\n' + HANG })
  const stopped = { runtime: 'r', app: 'a', stopped: true }
  // 사용자가 멈췄거나 지금 바꾸는 중이면 켜지 않는다. 묻는 이름도 바꾸지 않는다.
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
