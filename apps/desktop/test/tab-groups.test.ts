import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// 나눈 탭 그룹에 진짜 페이지 두 개가 함께 놓이는지 빌드한 앱에서 본다. 창은 숨긴다.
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

/** 창에 놓인 페이지(제목 → 자리). */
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

test('페이지 두 개를 나란히 놓고, 누른 페이지의 그룹으로 초점이 가며, 옮긴 자리를 따라간다', async () => {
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

  // 페이지를 누른 것은 화면에 오지 않고 앱이 알린다.
  await app.evaluate(({ webContents }) => {
    webContents
      .getAllWebContents()
      .find((w) => w.getTitle() === 'right')!
      .emit('focus')
  })
  await expect.poll(active).toBe('right')

  // 그룹의 자리가 서로 바뀌어도 크기는 같다. 자리만 바뀐 것도 따라간다.
  await win.locator(`[data-tab="browser-${left}"]`).click({ button: 'right' })
  expect(await win.locator('.tab-split').count()).toBe(0)
  await win.keyboard.press('Escape')
  await win.locator(`[data-tab="browser-${left}"]`).dragTo(win.locator(`[data-tab-panel="browser-${right}"]`), {
    targetPosition: { x: (at.right!.width + 20) * 0.95, y: at.right!.height / 2 },
  })
  await expect
    .poll(async () => {
      const now = await placed()
      return now.left && now.right ? now.right.x < now.left.x : '떼어짐'
    })
    .toBe(true)
})
