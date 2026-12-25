import { ipcMain } from 'electron'
import type { createBrowserHost } from './browser-host.js'
import { BROWSER_CAPTURE, BROWSER_INSERT, BROWSER_PLACE, EXTENSIONS, PASSWORDS } from './commands.js'

type FromPitter = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => boolean

/** 화면이 브라우저 페이지를 다루는 요청. Pitter 화면에서 온 것만 받는다. */
export function listenBrowser(browser: ReturnType<typeof createBrowserHost> | undefined, fromPitter: FromPitter): void {
  ipcMain.on(BROWSER_PLACE, (e, pageId: unknown, bounds: unknown) => {
    if (fromPitter(e)) browser?.place(pageId, bounds)
  })
  ipcMain.handle(BROWSER_CAPTURE, (e, pageId: unknown) => (fromPitter(e) ? browser?.capture(pageId) : '') ?? '')
  ipcMain.handle(BROWSER_INSERT, (e, pageId: unknown, text: unknown) =>
    fromPitter(e) && browser ? browser.insertText(pageId, text) : false,
  )
  ipcMain.handle(PASSWORDS, (e, a: unknown) =>
    fromPitter(e) && browser ? browser.passwords(a) : { failed: 'unavailable' },
  )
  ipcMain.handle(EXTENSIONS, (e, a: unknown) =>
    fromPitter(e) && browser ? browser.extensions(a, e.sender) : { ok: false, why: 'off' },
  )
}
