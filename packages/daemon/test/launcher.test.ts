import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { readCurrent, writeCurrent } from '../src/install/current.js'
import { runLauncher } from '../src/install/launcher.js'
import { logFile } from '../src/install/log-file.js'
import type { FromDaemon } from '../src/protocol.js'
import { cleanup, conptyDllPath, hostBinary, isAlive, root as packageRoot, sleep, testDir, waitFor } from './helpers.js'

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
  void launch()
  await waitFor(() => expect(starts()).toEqual(['a']))
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  await waitFor(() => expect(starts()).toEqual(['a', 'a 정상 종료', 'b']))
  // ready를 받으면 검증이 끝난 버전이다.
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

test('한 번 ready를 보낸 버전은 나중에 죽어도 되돌리지 않는다', async ({ onTestFinished }) => {
  const { root, starts, launch } = setup(onTestFinished, { a: READY, b: READY_THEN_DIE })
  writeCurrent(root, { runtime: 'r', app: 'b', previous: 'a' })
  void launch()
  await waitFor(() => expect(starts().length).toBeGreaterThanOrEqual(3))
  expect(new Set(starts())).toEqual(new Set(['b']))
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
  const base = testDir()
  const root = join(base, 'daemon')
  const dataDir = join(base, 'daemon-data')
  onTestFinished(() => cleanup(dataDir).then(() => cleanup(base)))
  mkdirSync(join(root, 'app/a'), { recursive: true })
  // 실제 묶음을 쓴다(global-setup이 만든다).
  writeFileSync(join(root, 'app/a/daemon.mjs'), readFileSync(join(packageRoot, 'out/app/daemon.mjs')))
  writeCurrent(root, { runtime: 'r', app: 'a' })
  const daemonArgs = ['--port', '0', '--no-tailscale', '--binary', hostBinary]
  if (conptyDllPath) daemonArgs.push('--conpty', conptyDllPath)
  const launch = () => {
    const child = spawn(process.execPath, [join(packageRoot, 'out/app/launcher.mjs'), root, ...daemonArgs], {
      stdio: ['ignore', 'ignore', 'inherit'],
      windowsHide: true,
    })
    const exited = new Promise<void>((r) => child.once('close', () => r()))
    const kill = async () => {
      child.kill('SIGKILL')
      await exited
    }
    onTestFinished(kill)
    return kill
  }
  const ports = () =>
    [...readFileSync(join(root, 'daemon.log'), 'utf8').matchAll(/127\.0\.0\.1:(\d+)/g)].map((m) => Number(m[1]))
  const port = (n: number) =>
    waitFor(() => {
      if (ports().length < n) throw new Error('아직 켜지지 않았다')
      return ports()[n - 1]!
    })
  const hello = async (p: number, token: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${p}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
    onTestFinished(() => ws.terminate())
    const got: FromDaemon[] = []
    ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as FromDaemon))
    const first = await waitFor(() => {
      const m = got.find((x) => x.type === 'hello')
      if (!m) throw new Error('hello가 없다')
      return m
    })
    return { ws, got, sessions: first.sessions }
  }

  const kill = launch()
  const first = await port(1)
  const clients = new Clients(dataDir)
  const { token } = clients.claim(clients.createCode())!
  const a = await hello(first, token)
  a.ws.send(JSON.stringify({ type: 'create', reqId: 'r', cwd: root, cols: 80, rows: 24 }))
  const reply = await waitFor(() => {
    const m = a.got.find((x) => x.type === 'reply')
    if (!m?.session) throw new Error('아직 만들지 못했다')
    return m.session
  })
  await kill()
  await waitFor(() => expect(fetch(`http://127.0.0.1:${first}/`)).rejects.toThrow())
  expect(isAlive(reply.pid)).toBe(true)

  launch()
  const b = await hello(await port(2), token)
  expect(b.sessions.map((s) => [s.id, s.pid, s.alive])).toEqual([[reply.id, reply.pid, true]])
})
