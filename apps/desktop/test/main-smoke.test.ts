import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { expectNoTitleBar } from './title-bar.js'

// 빌드한 main(out/main.mjs)을 실제 Electron으로 띄운다. 사용자 데이터는 임시 폴더, 창은 숨긴다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let userData: string

beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'krill-desktop-test-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
})

afterAll(async () => {
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
})

test('app starts server, window loads chrome, node:sqlite works', async () => {
  const win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  expect(win.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
  // 세션 토큰은 preload로만 받는다(주소에 없다).
  const krill = await win.evaluate(() => {
    const k = (window as unknown as { pitter?: { sessionToken: string; platform: string } }).pitter
    return { hasToken: (k?.sessionToken.length ?? 0) >= 32, platform: k?.platform }
  })
  expect(krill).toEqual({ hasToken: true, platform: 'darwin' })
  // 토큰은 실행 인자로 넘기지 않는다(같은 계정의 프로세스 목록에 보이지 않게).
  const token = await win.evaluate(
    () => (window as unknown as { pitter: { sessionToken: string } }).pitter.sessionToken,
  )
  const { stdout: ps } = await promisify(execFile)('ps', ['-ax', '-o', 'command='], { maxBuffer: 64 * 1024 * 1024 })
  expect(ps).not.toContain(token)
  expect(existsSync(join(userData, 'pitter.db'))).toBe(true)
  // vitest가 import()를 바꿔 쓰므로 Electron main 안에서는 getBuiltinModule로 꺼낸다.
  const sqlite = await app.evaluate(() => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
    return new DatabaseSync(':memory:').prepare('select 1 + 1 as n').get()
  })
  expect(sqlite).toEqual({ n: 2 })
})

test('새 프로필에서 폰 접속과 설정을 닫으면 키보드로 작업을 이어갈 수 있다', async () => {
  const win = await app.firstWindow()
  const phone = win.locator('.room-start').getByRole('button', { name: /^(폰 접속|Phone access)$/ })
  const settings = win.locator('.rail').getByRole('button', { name: /^(설정|Settings)$/ })
  for (const opener of [phone, settings]) {
    await opener.click()
    const dialog = win.getByRole('dialog')
    await dialog.waitFor()
    await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    if (opener === phone) {
      expect(await dialog.getByRole('button', { name: /^(폰 추가|Add phone)$/ }).isDisabled()).toBe(true)
    }
    await win.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await expect.poll(() => opener.evaluate((el) => el === document.activeElement)).toBe(true)
  }
})

test('화면에 보이는 이름과 키체인을 정하는 이름이 모두 Pitter다', async () => {
  const names = await app.evaluate(({ app: a, Menu }) => [a.getName(), Menu.getApplicationMenu()!.items[0]!.label])
  expect(names).toEqual(['Pitter', 'Pitter'])
})

test('창 맨 위는 제목 줄이 아니라 Pitter 화면이다', async () => {
  await expectNoTitleBar(await app.firstWindow(), [
    '.titlebar-left .brand-mark',
    '.rail button',
    '[data-region="right"] [role="tab"]',
  ])
})

test('왼쪽 패널을 가장 좁게 줄여도 버전이 다 보이고 창 단추와 겹치지 않는다', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await win.evaluate(() => localStorage.setItem('pitter.panelWidths', '{"left":220,"right":280}'))
  await win.reload()
  const version = win.locator('[data-app-version]')
  expect(await version.textContent()).toMatch(/^v\d+\.\d+\.\d+/)
  expect(await version.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoTitleBar(win, ['.titlebar-left .brand-mark', '[data-app-version]', '.titlebar-left button'])
})

test('묶은 pitter 명령이 켜진 앱의 티켓을 만들고 읽는다', async () => {
  await app.firstWindow()
  const cli = fileURLToPath(new URL('../out/cli/pitter.mjs', import.meta.url))
  const pitter = async (...args: string[]) => {
    const r = await promisify(execFile)(process.execPath, [cli, ...args], {
      env: { ...process.env, PITTER_USER_DATA: userData },
    })
    return r.stdout
  }
  expect(JSON.parse(await pitter('ticket', 'list', '--json'))).toEqual({ tickets: [] })
  await pitter('ticket', 'create', '--title', '앱 시험')
  expect(await pitter('ticket', 'update', 'PIT-1', '--status', 'review')).toBe('PIT-1  review  앱 시험  unassigned\n')
})

test('로컬 창이 고급 설정을 저장하고 재시작 전 원래 값으로 되돌린다', async () => {
  const win = await app.firstWindow()
  const result = await win.evaluate(async () => {
    type State = { settings: { electronHttp1CompatibilityMode: boolean }; restart: boolean }
    const { network } = (
      window as unknown as {
        pitter: { network: { get(): Promise<State>; save(value: State['settings']): Promise<State> } }
      }
    ).pitter
    const initial = await network.get()
    const next = await network.save({ ...initial.settings, electronHttp1CompatibilityMode: true })
    const restored = await network.save(initial.settings)
    return [next.restart, restored.restart]
  })
  expect(result).toEqual([true, false])
})

test('절전 방지를 상태 줄에서 바꾸면 실제로 풀리고 저장된다', async () => {
  const win = await app.firstWindow()
  const tool = win.locator('.status-tool').first().locator('> button')
  await tool.click()
  const radios = win.locator('.status-pop input[type=radio]')
  await expect
    .poll(() => radios.evaluateAll((all) => all.map((r) => (r as HTMLInputElement).checked)))
    .toEqual([true, false, false])
  expect(await tool.getAttribute('data-on')).toBe('true')
  // 시험 창에는 연결된 기기가 없으니 일하는 에이전트도 없다.
  await radios.nth(1).click()
  await expect.poll(() => tool.getAttribute('data-on')).toBe('false')
  expect(JSON.parse(readFileSync(join(userData, 'caffeinate.json'), 'utf8'))).toEqual({ mode: 'agents', screen: false })
  await win.keyboard.press('Escape')
})

test('데스크톱 옵션을 저장하고 메뉴 막대 아이콘을 다시 켠다', async () => {
  const win = await app.firstWindow()
  const saved = await win.evaluate(async () => {
    type Options = { showMenuBarIcon: boolean; updateDelayDays: number; automaticUpdateMode: string }
    const { desktopOptions: api } = (
      window as unknown as {
        pitter: {
          desktopOptions: {
            get(): Promise<{ options: Options; canCheck: boolean }>
            patch(p: Partial<Options>): Promise<{ options: Options }>
            check(): Promise<boolean>
          }
        }
      }
    ).pitter
    const initial = await api.get()
    const hidden = await api.patch({ showMenuBarIcon: false, updateDelayDays: 14, automaticUpdateMode: 'off' })
    const restored = await api.patch({ showMenuBarIcon: true })
    return { initial, hidden, restored, checked: await api.check() }
  })
  expect(saved.initial.canCheck).toBe(false)
  expect(saved.checked).toBe(false)
  expect(saved.hidden.options.showMenuBarIcon).toBe(false)
  expect(saved.restored.options).toMatchObject({
    showMenuBarIcon: true,
    updateDelayDays: 14,
    automaticUpdateMode: 'off',
  })
  expect(JSON.parse(readFileSync(join(userData, 'desktop-options.json'), 'utf8'))).toEqual(saved.restored.options)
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
