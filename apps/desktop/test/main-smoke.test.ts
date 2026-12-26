import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { expectNoTitleBar } from './title-bar.js'

// Launches the built main (out/main.mjs) in real Electron. User data goes to a temporary folder and the window is hidden.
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
  // The session token is received only through preload (it is not in the address).
  const krill = await win.evaluate(() => {
    const k = (window as unknown as { pitter?: { sessionToken: string; platform: string } }).pitter
    return { hasToken: (k?.sessionToken.length ?? 0) >= 32, platform: k?.platform }
  })
  expect(krill).toEqual({ hasToken: true, platform: 'darwin' })
  // The token is not passed as a launch argument (so it does not show in the process list of the same account).
  const token = await win.evaluate(
    () => (window as unknown as { pitter: { sessionToken: string } }).pitter.sessionToken,
  )
  const { stdout: ps } = await promisify(execFile)('ps', ['-ax', '-o', 'command='], { maxBuffer: 64 * 1024 * 1024 })
  expect(ps).not.toContain(token)
  expect(existsSync(join(userData, 'pitter.db'))).toBe(true)
  // vitest rewrites import(), so inside Electron main it is taken with getBuiltinModule.
  const sqlite = await app.evaluate(() => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
    return new DatabaseSync(':memory:').prepare('select 1 + 1 as n').get()
  })
  expect(sqlite).toEqual({ n: 2 })
})

test('in a new profile, work goes on by keyboard after closing phone access and settings', async () => {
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

test('both the displayed name and the name that picks the keychain item are Pitter', async () => {
  const names = await app.evaluate(({ app: a, Menu }) => [a.getName(), Menu.getApplicationMenu()!.items[0]!.label])
  expect(names).toEqual(['Pitter', 'Pitter'])
})

test('the top of the window is the Pitter screen, not a title bar', async () => {
  await expectNoTitleBar(await app.firstWindow(), [
    '.titlebar-left .brand-mark',
    '.rail button',
    '[data-region="right"] [role="tab"]',
  ])
})

test('the version stays fully visible and clear of the window buttons with the narrowest left panel', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await win.evaluate(() => localStorage.setItem('pitter.panelWidths', '{"left":220,"right":280}'))
  await win.reload()
  const version = win.locator('[data-app-version]')
  expect(await version.textContent()).toMatch(/^v\d+\.\d+\.\d+/)
  expect(await version.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoTitleBar(win, ['.titlebar-left .brand-mark', '[data-app-version]', '.titlebar-left button'])
})

test('the bundled pitter command creates and reads tickets of the running app', async () => {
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

test('the local window saves advanced settings and restores the original values before a restart', async () => {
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

test('changing sleep prevention in the status bar really releases it and saves it', async () => {
  const win = await app.firstWindow()
  const tool = win.locator('.status-tool').first().locator('> button')
  await tool.click()
  const radios = win.locator('.status-pop input[type=radio]')
  await expect
    .poll(() => radios.evaluateAll((all) => all.map((r) => (r as HTMLInputElement).checked)))
    .toEqual([true, false, false])
  expect(await tool.getAttribute('data-on')).toBe('true')
  // The test window has no connected devices, so no agents are working either.
  await radios.nth(1).click()
  await expect.poll(() => tool.getAttribute('data-on')).toBe('false')
  expect(JSON.parse(readFileSync(join(userData, 'caffeinate.json'), 'utf8'))).toEqual({ mode: 'agents', screen: false })
  await win.keyboard.press('Escape')
})

test('saves desktop options and turns the menu bar icon on again', async () => {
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
  // After close() ends, window cleanup in the main process can be slightly late, so wait for it.
  // Include the id and visibility, so a failure shows whether the leftover window is the original or a new one.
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
