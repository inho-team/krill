import { build } from 'esbuild'
import electron from 'electron'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'

// 서버는 앱의 메인 프로세스에 있다. 업데이트 창이 떠 있는 동안에도 답하는지 실제 Electron에서 본다.
type State = {
  asked: number
  answers: number[]
  told: string[]
  opened: number
  received: number
  news: unknown
  raised: number
  visible: boolean
}
let dir: string
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pitter-updates-'))
  writeFileSync(join(dir, 'package.json'), '{"name":"updates-test","version":"0.0.1","main":"main.cjs"}')
  await build({
    entryPoints: [fileURLToPath(new URL('./updates-app.ts', import.meta.url))],
    outfile: join(dir, 'main.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
  })
})
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))

async function start() {
  const data = mkdtempSync(join(tmpdir(), 'pitter-updates-data-'))
  const app = spawn(electron as unknown as string, [dir], {
    env: { ...process.env, PITTER_USER_DATA: data },
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const exited = new Promise<void>((r) => app.once('exit', () => r()))
  onTestFinished(async () => {
    app.kill('SIGKILL')
    await exited
    rmSync(data, { recursive: true, force: true, maxRetries: 5 })
  })
  const port = await new Promise<string>((ok, fail) => {
    createInterface(app.stdout).on('line', (l) => l.startsWith('port=') && ok(l.slice(5)))
    app.once('exit', () => fail(new Error('시험 앱이 먼저 끝났다')))
  })
  const get = async (path = '/') =>
    (await (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(5000) })).json()) as State
  return { get, exited }
}

/** 창이 뜰 때까지 기다린 뒤, 떠 있는 동안 서버가 이어서 답하는지 본다. */
async function answersWhileAsking(get: (path?: string) => Promise<State>) {
  await expect.poll(async () => (await get()).asked).toBe(1)
  // 창은 물어본 다음에 화면에 붙는다. 붙은 뒤까지 본다.
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 250))
    expect(await get()).toMatchObject({ asked: 1, answers: [], visible: true })
  }
}

test.for([
  ['창이 없을 때'],
  ['창이 보일 때', '/open'],
  ['창을 숨겼을 때', '/open', '/hide'],
  ['최소화했을 때', '/open', '/minimize'],
])('%s 확인을 눌러도 업데이트 창이 서버를 멈추지 않는다', async ([, ...before]) => {
  const { get } = await start()
  for (const path of before) await get(path)
  await get('/manual')
  await answersWhileAsking(get)
  // 창을 닫으면 나중에를 고른 것으로 끝난다.
  await get('/close')
  await expect.poll(async () => (await get()).answers).toEqual([1])
})

test('자동 확인은 창을 띄우지 않고 한 번만 알린다. 알림을 누르면 묻는다', async () => {
  const { get } = await start()
  await get('/auto')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전이 있습니다.'])
  await get('/auto')
  await new Promise((r) => setTimeout(r, 300))
  expect(await get()).toMatchObject({ asked: 0, raised: 0, told: ['새 버전이 있습니다.'], visible: false })
  await get('/click')
  await answersWhileAsking(get)
})

test('업데이트 창이 떠 있어도 앱을 끝낼 수 있다', async () => {
  const { get, exited } = await start()
  await get('/manual')
  await answersWhileAsking(get)
  await get('/quit')
  await exited
})

test('묻는 중에 창이 사라져도 취소로 끝나 다시 확인할 수 있다', async () => {
  const { get } = await start()
  await get('/manual')
  await answersWhileAsking(get)
  await get('/destroy')
  await expect.poll(async () => (await get()).visible).toBe(false)
  await get('/manual')
  // 앞의 확인이 끝나지 않았으면 진행 중이라는 창만 뜬다. 다운로드를 고르면 받기까지 가야 한다.
  await expect.poll(async () => (await get()).asked).toBe(2)
  await get('/destroy')
  await get('/accept-hide')
  await get('/manual')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전을 내려받았습니다.'])
})

test('다 받은 뒤 창이 숨어 있으면 앞으로 띄우지 않고 알린다. 누르면 창을 열어 묻는다', async () => {
  const { get } = await start()
  await get('/accept-hide')
  await get('/manual')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전을 내려받았습니다.'])
  expect(await get()).toMatchObject({ asked: 1, raised: 1, visible: false })
  await get('/click')
  await expect.poll(() => get()).toMatchObject({ asked: 2, raised: 2, visible: true })
})

test('다 받은 뒤 창이 보이면 앞으로 가져오지 않고 그 창에 붙여 묻는다', async () => {
  const { get } = await start()
  await get('/accept-stay')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ asked: 2, raised: 1, told: [], visible: true })
})

test('자동으로 받은 때는 창이 보여도 알림만 띄운다', async () => {
  const { get } = await start()
  await get('/open')
  await get('/mode-auto')
  await get('/auto')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전을 내려받았습니다.'])
  expect(await get()).toMatchObject({ asked: 0, raised: 1, opened: 0 })
})

test('찾은 버전을 화면에 알린다. 받아 둔 파일이 있으면 다시 받지 않고 설치를 묻는다', async () => {
  const { get } = await start()
  await get('/auto')
  await expect.poll(async () => (await get()).news).toEqual({ version: '99.0.0', ready: false })
  await get('/mode-auto')
  await get('/accept-hide')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ news: { version: '99.0.0', ready: true }, received: 1, asked: 1 })
  await expect.poll(async () => (await get()).told.length).toBe(2)
  // 설치 파일을 여는 것으로 답한다.
  await get('/accept-stay')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ asked: 2, opened: 1, received: 1 })
})

test('받아 둔 파일이 바뀌었으면 열지 않고 다시 받을지 묻는다', async () => {
  const { get } = await start()
  await get('/mode-auto')
  await get('/auto')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전을 내려받았습니다.'])
  await get('/spoil')
  await get('/accept-hide')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ asked: 1, opened: 0, received: 2 })
})
