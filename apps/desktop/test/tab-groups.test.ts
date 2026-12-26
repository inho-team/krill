import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// Checks in the built app that two real pages are placed together in split tab groups. The window is hidden.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let dir: string
let site: Awaited<ReturnType<typeof startSite>>

beforeAll(async () => {
  site = await startSite()
  dir = mkdtempSync(join(tmpdir(), 'pitter-groups-test-'))
  app = await electron.launch({ args: [main], env: { ...process.env, PITTER_USER_DATA: dir, PITTER_TEST_HIDDEN: '1' } })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
}, 60_000)
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

/** Pages placed in the window (title → bounds). */
const placed = () =>
  app.evaluate(({ BrowserWindow }) => {
    const out: Record<string, { x: number; y: number; width: number; height: number }> = {}
    for (const w of BrowserWindow.getAllWindows())
      if (w.webContents.getURL().includes('127.0.0.1') || w.webContents.getURL().includes('localhost'))
        for (const v of w.contentView.children)
          if ('webContents' in v) out[(v as Electron.WebContentsView).webContents.getTitle()] = v.getBounds()
    return out
  })
const active = () => win.locator('.tab-area-strip[data-focused=true] [data-active=true]').innerText()

test('places two pages side by side, focuses the group of the pressed page, and follows moves', async () => {
  const [left, right] = await app.evaluate(
    (_e, url) => ['left', 'right'].map((t) => globalThis.pitterBrowser.openMine(`${url}/?t=${t}`).id),
    site.url,
  )
  await win.locator(`[data-tab="browser-${right}"] [role=tab]`).click()
  await expect.poll(async () => Object.keys(await placed()), { timeout: 10_000 }).toContain('right')

  await win.locator(`[data-tab="browser-${right}"]`).click({ button: 'right' })
  await win.locator('.tab-split button').first().click()
  await win.locator(`[data-tab="browser-${left}"] [role=tab]`).click()
  await expect.poll(async () => Object.keys(await placed()).toSorted(), { timeout: 10_000 }).toEqual(['left', 'right'])
  const at = await placed()
  expect(at.left!.x + at.left!.width).toBeLessThan(at.right!.x)
  expect(await active()).toBe('left')

  // A press on the page does not reach the screen; the app reports it.
  await app.evaluate(({ webContents }) => {
    webContents
      .getAllWebContents()
      .find((w) => w.getTitle() === 'right')!
      .emit('focus')
  })
  await expect.poll(active).toBe('right')

  // The groups keep their size when they swap places. It follows a change of position alone too.
  await win.locator(`[data-tab="browser-${left}"]`).click({ button: 'right' })
  expect(await win.locator('.tab-split').count()).toBe(0)
  await win.keyboard.press('Escape')
  await win.locator(`[data-tab="browser-${left}"]`).dragTo(win.locator(`[data-tab-panel="browser-${right}"]`), {
    targetPosition: { x: (at.right!.width + 20) * 0.95, y: at.right!.height / 2 },
  })
  await expect
    .poll(async () => {
      const now = await placed()
      return now.left && now.right ? now.right.x < now.left.x : 'detached'
    })
    .toBe(true)
})
