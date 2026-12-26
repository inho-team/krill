import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The mail tab in the real app without an account. No mail service is contacted.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let userData: string

beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'pitter-mail-ui-'))
  app = await electron.launch({
    args: [main, '--lang=en'],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  // Never opens the browser of the person running the tests.
  await app.evaluate(({ shell }) => {
    Object.assign(globalThis, { opened: [] })
    shell.openExternal = async (url) => void (globalThis as unknown as { opened: string[] }).opened.push(url)
  })
}, 60_000)
afterAll(async () => {
  await app?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
const press = (to: string) => win.evaluate((url) => void window.open(url), `pitter-mail:${encodeURIComponent(to)}`)

test('starts without an account, and a link is shown before it is opened', async () => {
  // A new profile starts with a chat, so the tab is opened from the quick move.
  await win.keyboard.press('ControlOrMeta+K')
  await win.getByRole('combobox').fill('Mail')
  await win.getByRole('option', { name: /^Mail/ }).first().click()
  await win.getByText('No mail account yet').waitFor()
  await press('https://a.example.com/?q=1')
  const dialog = win.getByRole('dialog', { name: 'Open this link?' })
  await dialog.getByText('https://a.example.com/?q=1').waitFor()
  expect(await opened()).toEqual([])
  await dialog.getByRole('button', { name: 'Open in browser' }).click()
  await expect.poll(opened).toEqual(['https://a.example.com/?q=1'])
  await press('javascript:alert(1)')
  await press('file:///etc/hosts')
  await press('https://b.example.com/')
  // Only the last one is an address that may be shown.
  await dialog.getByText('https://b.example.com/').waitFor()
  expect(await opened()).toHaveLength(1)
})
