import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserAct, BrowserFound } from '@pitter/protocol'
import { afterAll, beforeAll, expect } from 'vitest'
import { startSite } from './site.js'

// 내 탭의 도구를 빌드한 앱에서 확인한다. 앱이 붙인 화면과 페이지를 실제로 놓은 채로 본다.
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
    // 사이트별 규칙을 이 컴퓨터의 시험 서버로 확인한다.
    // 카메라와 마이크가 없는 CI에서는 권한을 묻기도 전에 없다고 답하므로 가짜 장치를 둔다.
    args: [
      main,
      '--lang=en',
      '--host-resolver-rules=MAP www.coupang.com 127.0.0.1',
      '--use-fake-device-for-media-stream',
    ],
    env: { ...process.env, PITTER_USER_DATA: join(dir, 'data'), PITTER_TEST_HIDDEN: '1' },
  })
  // 듣는 곳이 없으면 Playwright가 페이지의 창을 먼저 닫아 버린다.
  app.context().on('dialog', () => {})
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  await app.evaluate(({ app: a }, d) => a.setPath('downloads', d), dir)
  // 앞 시험이 제목이 같은 탭을 남긴다. 창에 놓인 것을 먼저 고른다.
  await app.evaluate(({ BrowserWindow, webContents }) => {
    globalThis.pageTitled = (title) => {
      const placed = BrowserWindow.getAllWindows().flatMap((w) =>
        w.contentView.children.map((v) => (v as Electron.WebContentsView).webContents),
      )
      return [...placed, ...webContents.getAllWebContents()].find((w) => w?.getTitle() === title)!
    }
  })
  // 앱이 세션에 건 권한 처리기를 받아 둔다. 숨긴 창에서는 전체 화면 요청의 결과가 페이지에 오지 않는다.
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
/** 탭을 열어 화면이 놓을 때까지 기다린다. */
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
  JSON.parse(await run<string>('도구', 'info()')) as [number, number, number, boolean, boolean]
/** 제목으로 페이지를 찾으므로 같은 페이지를 남기지 않는다. */
export const shut = (id: string) =>
  app.evaluate((_e, i) => {
    if (globalThis.pitterBrowser.myPage(i)) globalThis.pitterBrowser.closePage(i)
  }, id)
export const ask = () => win.locator('[data-active-pane] .browser-ask')
