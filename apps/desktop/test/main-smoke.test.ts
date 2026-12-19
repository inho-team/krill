import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

// 빌드한 main(out/main.mjs)을 실제 Electron으로 띄운다. 사용자 데이터는 임시 폴더, 창은 숨긴다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let userData: string

beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'krill-desktop-test-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, KRILL_USER_DATA: userData, KRILL_TEST_HIDDEN: '1' },
  })
})

afterAll(async () => {
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('app starts server, window loads chrome, node:sqlite works', async () => {
  const win = await app.firstWindow()
  await win.waitForSelector('header', { timeout: 30_000 })
  expect(win.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
  // 세션 토큰은 preload로만 받는다(주소에 없다).
  const krill = await win.evaluate(() => {
    const k = (window as unknown as { krill?: { sessionToken: string; platform: string } }).krill
    return { hasToken: (k?.sessionToken.length ?? 0) >= 32, platform: k?.platform }
  })
  expect(krill).toEqual({ hasToken: true, platform: 'darwin' })
  expect(existsSync(join(userData, 'krill.db'))).toBe(true)
  // vitest가 import()를 바꿔 쓰므로 Electron main 안에서는 getBuiltinModule로 꺼낸다.
  const sqlite = await app.evaluate(() => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
    return new DatabaseSync(':memory:').prepare('select 1 + 1 as n').get()
  })
  expect(sqlite).toEqual({ n: 2 })
})

test('closing window keeps process alive in tray', async () => {
  const win = await app.firstWindow()
  const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.id))
  await win.close()
  // close()가 끝나도 main 프로세스의 창 정리는 조금 늦을 수 있어 기다려 본다.
  // 실패하면 남은 창이 원래 창인지 새로 열린 창인지 보이게 id·표시 여부를 함께 싣는다.
  await expect
    .poll(
      () =>
        app.evaluate(async ({ BrowserWindow, app: a }) => ({
          windows: BrowserWindow.getAllWindows().map((w) => ({ id: w.id, visible: w.isVisible() })),
          ready: a.isReady(),
        })),
      { timeout: 5_000 },
    )
    .toEqual({ windows: [], ready: true })
  expect(before).toHaveLength(1)
})
