import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startPitterServer, type PitterServer } from '@pitter/server'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { fakeOrca } from '../../../packages/server/test/fake-orca.js'
import { expectNoTitleBar } from './title-bar.js'

// 원격 모드(Windows 앱)를 맥에서 PITTER_REMOTE=1로 띄워, 시험 안에서 켠 Pitter 서버(가짜 orca)에 붙인다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
const TOKEN = 'remote-smoke-token-0000000000000000000000000000000000'
let server: PitterServer
let ext: string
let code: string
let userData: string
let dataDir: string
const fake = fakeOrca()
let app: ElectronApplication | undefined

const local = (p: string, init: RequestInit = {}) =>
  fetch(`${server.url}${p}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
  }).then((r) => r.json())

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'krill-remote-server-'))
  userData = mkdtempSync(join(tmpdir(), 'krill-remote-app-'))
  server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
    orca: fake.deps,
    log: () => {},
    tailscale: async (args) =>
      args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.example.ts.net.' } }) : '',
  })
  await local('/api/v1/hosts/local', { method: 'POST', body: JSON.stringify({ name: 'Mac' }) })
  const st = (await local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })) as {
    port: number
  }
  ext = `http://127.0.0.1:${st.port}`
  code = ((await local('/api/v1/remote/code', { method: 'POST' })) as { code: string }).code
})

afterAll(async () => {
  await app?.close()
  await server?.close()
  rmSync(userData, { recursive: true, force: true })
  rmSync(dataDir, { recursive: true, force: true })
})

const launch = () =>
  electron.launch({
    // 화면 언어를 영어로 고정한다(OS 언어와 무관하게).
    args: [main, '--lang=en-US'],
    env: { ...process.env, PITTER_REMOTE: '1', PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })

test('원격 모드: 주소를 받고 컴퓨터를 등록해 맥북 Pitter 화면을 연다', async () => {
  app = await launch()
  const win = await app.firstWindow()
  await win.getByRole('heading', { name: 'Connect to Pitter on your Mac' }).waitFor({ timeout: 20_000 })
  // 헤더가 없는 화면도 맨 위를 끌어 창을 옮긴다.
  await expectNoTitleBar(win, ['#url', '#go'])
  await win.getByLabel('Pitter address').fill('http://example.com')
  await win.getByRole('button', { name: 'Connect' }).click()
  await expect.poll(() => win.getByRole('alert').textContent()).toBe('Only https addresses work.')
  await win.getByLabel('Pitter address').fill(ext)
  await win.getByRole('button', { name: 'Connect' }).click()
  await win.getByRole('heading', { name: 'Add this computer' }).waitFor({ timeout: 20_000 })
  await expectNoTitleBar(win, ['input', 'button'])
  await win.getByLabel('Code').fill(code)
  await win.getByLabel('Name of this computer').fill('Office PC')
  await win.getByRole('button', { name: 'Add this computer' }).click()
  await win.waitForSelector('.titlebar-left', { timeout: 20_000 })
  expect(new URL(win.url()).origin).toBe(ext)
  await expectNoTitleBar(win, ['.titlebar-left .brand-mark', '.rail button', '[data-region="right"] [role="tab"]'])
  const k = await win.evaluate(() => {
    const w = (window as unknown as { pitter?: Record<string, unknown> }).pitter
    return { remote: w?.remote, token: w?.sessionToken, caffeinate: 'caffeinate' in (w ?? {}) }
  })
  expect(k).toEqual({ remote: true, token: '', caffeinate: false })
})

test('원격 모드: 서버 알림을 OS 알림으로 띄운다', async () => {
  await app!.evaluate(({ Notification }) => {
    const g = globalThis as unknown as { shown: string[] }
    g.shown = []
    Notification.prototype.show = function (this: { title: string; body: string }) {
      g.shown.push(`${this.title}|${this.body}`)
    }
  })
  await expect.poll(() => fake.statusSubs.length).toBeGreaterThan(0)
  const sink = fake.statusSubs.at(-1)!
  const s = (status: 'working' | 'attention') => ({
    hostId: sink.hostId,
    sessionId: 's1',
    worktreeId: 'wt',
    agent: 'claude',
    status,
    title: 'Fix login',
    updatedAt: 1,
  })
  sink.sink.onSnapshot([s('working')])
  sink.sink.onStatus(s('attention'))
  await expect
    .poll(() => app!.evaluate(() => (globalThis as unknown as { shown: string[] }).shown), { timeout: 10_000 })
    .toEqual(['Fix login needs you|Open Pitter to answer.'])
})

test('원격 모드: 창을 닫으면 숨기고, 다시 켜면 저장한 주소로 바로 붙는다', async () => {
  // 사용자가 창을 닫는 것과 같게 BrowserWindow.close()를 부른다.
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect
    .poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())))
    .toEqual([false])
  const proc = app!.process()
  const exited = proc.exitCode !== null ? Promise.resolve() : new Promise((r) => proc.once('exit', r))
  await app!.close()
  await exited
  // Windows는 보조 프로세스가 단일 인스턴스 잠금을 조금 늦게 푼다.
  if (process.platform === 'win32') await new Promise((r) => setTimeout(r, 5000))
  app = await launch()
  const again = await app.firstWindow()
  await again.waitForSelector('.titlebar-left', { timeout: 20_000 })
  expect(new URL(again.url()).origin).toBe(ext)
})

test('원격 모드: Windows 종료·로그오프(session-end) 뒤 닫기는 숨기지 않고 창을 닫는다', async () => {
  await app!.firstWindow()
  await app!.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!
    w.emit('session-end')
    w.close()
  })
  await expect.poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)
})
