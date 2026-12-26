import { clipboard, ClipboardItem, ipcMain, nativeImage } from 'electron'
import type { createBrowserHost } from './browser-host.js'
import { BROWSER_CAPTURE, BROWSER_COPY, BROWSER_INSERT, BROWSER_PLACE, EXTENSIONS, PASSWORDS } from './commands.js'

type FromPitter = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => boolean

/** Puts text or an image (base64 PNG) on the clipboard and answers whether it worked. */
async function copy(what: unknown): Promise<boolean> {
  const { text, png } = (what ?? {}) as { text?: unknown; png?: unknown }
  if (typeof text === 'string' && text) {
    await clipboard.writeText(text)
    return true
  }
  if (typeof png !== 'string') return false
  const image = Buffer.from(png, 'base64')
  if (nativeImage.createFromBuffer(image).isEmpty()) return false
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([image], { type: 'image/png' }) })])
  return true
}

/** Requests from the screen to manage browser pages. Accepted only from the Pitter screen. */
export function listenBrowser(browser: ReturnType<typeof createBrowserHost> | undefined, fromPitter: FromPitter): void {
  ipcMain.on(BROWSER_PLACE, (e, pageId: unknown, bounds: unknown) => {
    if (fromPitter(e)) browser?.place(pageId, bounds)
  })
  ipcMain.handle(BROWSER_CAPTURE, (e, pageId: unknown) => (fromPitter(e) ? browser?.capture(pageId) : '') ?? '')
  ipcMain.handle(BROWSER_COPY, (e, what: unknown) => fromPitter(e) && copy(what))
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
