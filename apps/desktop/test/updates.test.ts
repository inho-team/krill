import { build } from 'esbuild'
import electron from 'electron'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'

// The server is in the app's main process. Checks in real Electron that it answers while an update dialog is open.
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
    app.once('exit', () => fail(new Error('The test app ended first')))
  })
  const get = async (path = '/') =>
    (await (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(5000) })).json()) as State
  return { get, exited }
}

/** Waits until the dialog appears, then checks that the server keeps answering while it is open. */
async function answersWhileAsking(get: (path?: string) => Promise<State>) {
  await expect.poll(async () => (await get()).asked).toBe(1)
  // The dialog attaches to the screen after asking. Watch until after it attaches.
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 250))
    expect(await get()).toMatchObject({ asked: 1, answers: [], visible: true })
  }
}

test.for([
  ['with no window'],
  ['with the window visible', '/open'],
  ['with the window hidden', '/open', '/hide'],
  ['with the window minimized', '/open', '/minimize'],
])('%s, the update dialog of a manual check does not stop the server', async ([, ...before]) => {
  const { get } = await start()
  for (const path of before) await get(path)
  await get('/manual')
  await answersWhileAsking(get)
  // Closing the window ends it as if Later was chosen.
  await get('/close')
  await expect.poll(async () => (await get()).answers).toEqual([1])
})

test('an automatic check shows no dialog and notifies once; clicking the notification asks', async () => {
  const { get } = await start()
  await get('/auto')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전이 있습니다.'])
  await get('/auto')
  await new Promise((r) => setTimeout(r, 300))
  expect(await get()).toMatchObject({ asked: 0, raised: 0, told: ['새 버전이 있습니다.'], visible: false })
  await get('/click')
  await answersWhileAsking(get)
})

test('the app can quit while the update dialog is open', async () => {
  const { get, exited } = await start()
  await get('/manual')
  await answersWhileAsking(get)
  await get('/quit')
  await exited
})

test('if the window disappears while asking, it ends as cancelled and can check again', async () => {
  const { get } = await start()
  await get('/manual')
  await answersWhileAsking(get)
  await get('/destroy')
  await expect.poll(async () => (await get()).visible).toBe(false)
  await get('/manual')
  // If the earlier check had not ended, only an in-progress dialog would appear. Choosing download must go on to downloading.
  await expect.poll(async () => (await get()).asked).toBe(2)
  await get('/destroy')
  await get('/accept-hide')
  await get('/manual')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전을 내려받았습니다.'])
})

test('notifies without raising a window hidden after the download; clicking opens it and asks', async () => {
  const { get } = await start()
  await get('/accept-hide')
  await get('/manual')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전을 내려받았습니다.'])
  expect(await get()).toMatchObject({ asked: 1, raised: 1, visible: false })
  await get('/click')
  await expect.poll(() => get()).toMatchObject({ asked: 2, raised: 2, visible: true })
})

test('if the window is visible after the download, asks attached to it without raising it', async () => {
  const { get } = await start()
  await get('/accept-stay')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ asked: 2, raised: 1, told: [], visible: true })
})

test('an automatic download only notifies even if the window is visible', async () => {
  const { get } = await start()
  await get('/open')
  await get('/mode-auto')
  await get('/auto')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전을 내려받았습니다.'])
  expect(await get()).toMatchObject({ asked: 0, raised: 1, opened: 0 })
})

test('reports the found version to the screen, and asks to install a downloaded file without a new download', async () => {
  const { get } = await start()
  await get('/auto')
  await expect.poll(async () => (await get()).news).toEqual({ version: '99.0.0', ready: false })
  await get('/mode-auto')
  await get('/accept-hide')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ news: { version: '99.0.0', ready: true }, received: 1, asked: 1 })
  await expect.poll(async () => (await get()).told.length).toBe(2)
  // Answer by opening the installer.
  await get('/accept-stay')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ asked: 2, opened: 1, received: 1 })
})

test('if the downloaded file changed, does not open it and asks to download again', async () => {
  const { get } = await start()
  await get('/mode-auto')
  await get('/auto')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전을 내려받았습니다.'])
  await get('/spoil')
  await get('/accept-hide')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ asked: 1, opened: 0, received: 2 })
})
