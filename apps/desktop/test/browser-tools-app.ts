import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserAct, BrowserFound } from '@pitter/protocol'
import { afterAll, beforeAll, expect } from 'vitest'
import { startSite } from './site.js'

// Checks the tools of my tabs in the built app, with the app's own screen and pages actually placed.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
declare global {
  var pageTitled: (title: string) => Electron.WebContents
}
export let app: ElectronApplication
export let win: Page
export let dir: string
export let site: Awaited<ReturnType<typeof startSite>>

beforeAll(async () => {
  site = await startSite()
  dir = mkdtempSync(join(tmpdir(), 'krill-browser-tools-'))
  app = await electron.launch({
    // Check per-site rules with a test server on this computer.
    // CI without a camera or microphone answers that there is none before asking for permission, so use fake devices.
    args: [
      main,
      '--lang=en',
      '--host-resolver-rules=MAP www.coupang.com 127.0.0.1',
      '--use-fake-device-for-media-stream',
    ],
    env: { ...process.env, PITTER_USER_DATA: join(dir, 'data'), PITTER_TEST_HIDDEN: '1' },
  })
  // Without a listener, Playwright closes the page's dialog first.
  app.context().on('dialog', () => {})
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  await app.evaluate(({ app: a }, d) => a.setPath('downloads', d), dir)
  // Earlier tests leave tabs with the same title. Choose the one placed in the window first.
  await app.evaluate(({ BrowserWindow, webContents }) => {
    globalThis.pageTitled = (title) => {
      const placed = BrowserWindow.getAllWindows().flatMap((w) =>
        w.contentView.children.map((v) => (v as Electron.WebContentsView).webContents),
      )
      return [...placed, ...webContents.getAllWebContents()].find((w) => w?.getTitle() === title)!
    }
  })
  // Keep the permission handler the app set on the session. In a hidden window the result of a full screen request does not reach the page.
  await app.evaluate(({ session }) => {
    const proto = Object.getPrototypeOf(session.defaultSession) as Electron.Session
    const set = proto.setPermissionRequestHandler
    proto.setPermissionRequestHandler = function (this: Electron.Session, h) {
      Object.assign(globalThis, { asked: h })
      return set.call(this, h)
    }
  })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

export const page = (id: string) =>
  app.evaluate((_e, i) => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === i), id)
/** Opens a tab and waits until the screen places it. */
export async function open(url: string): Promise<string> {
  const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, url)
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await expect.poll(async () => (await page(id))?.loading, { timeout: 10_000 }).toBe(false)
  return id
}
export const act = (id: string, a: BrowserAct) =>
  app.evaluate((_e, x) => globalThis.pitterBrowser.act(x.id, x.a), { id, a }) as Promise<BrowserFound | void>
export const run = <T>(title: string, code: string): Promise<T> =>
  app.evaluate(async (_e, a) => (await globalThis.pageTitled(a.title).executeJavaScript(a.code, true)) as T, {
    title,
    code,
  })
export const press = (title: string, keyCode: string, modifiers: ('meta' | 'control' | 'shift' | 'alt')[]) =>
  app.evaluate(
    (_e, a) => {
      const wc = globalThis.pageTitled(a.title)
      wc.sendInputEvent({ type: 'keyDown', keyCode: a.keyCode, modifiers: a.modifiers })
    },
    { title, keyCode, modifiers },
  )
export const mod = process.platform === 'darwin' ? 'meta' : 'control'
export const bounds = (title: string) =>
  app.evaluate(({ BrowserWindow }, t) => {
    for (const w of BrowserWindow.getAllWindows())
      for (const v of w.contentView.children) {
        const wc = (v as Electron.WebContentsView).webContents
        if (wc?.getTitle() === t) return v.getBounds()
      }
    return undefined
  }, title)
export const info = async () =>
  JSON.parse(await run<string>('Tools', 'info()')) as [number, number, number, boolean, boolean]
/** Pages are found by title, so do not leave the same page behind. */
export const shut = (id: string) =>
  app.evaluate((_e, i) => {
    if (globalThis.pitterBrowser.myPage(i)) globalThis.pitterBrowser.closePage(i)
  }, id)
export const ask = () => win.locator('[data-active-pane] .browser-ask')
