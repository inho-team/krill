import { BrowserScreenInput, type BrowserScreenMessage } from '@pitter/protocol'
import type { WebSocket } from 'ws'
import type { BrowserScreens } from './browser-screen.js'
import { BrowserError } from './browser-url.js'

/** Close code when the page cannot be viewed. ws.ts closes with 4401 when the device is revoked. */
export const BROWSER_WS_UNKNOWN_PAGE = 4404

/**
 * One /api/v1/browser-ws?page=<id>[&cursor=1][&files=1] connection. cursor marks a screen that answers arrived when the cursor gets there;
 * files marks a screen that can upload files the page asks for.
 * Server→screen: images (device frames) and BrowserScreenMessage;
 * screen→server: BrowserScreenInput. ws.ts checks authentication and Origin first.
 */
export function browserSocket(
  ws: WebSocket,
  screens: BrowserScreens,
  pageId: string | null,
  isRevoked: () => boolean,
  arrives: boolean,
  /** For a registered phone, its ID. It can view my tabs it borrowed. */
  device?: string,
  /** A screen that can upload files the page asks for. */
  files = false,
): void {
  const open = () => ws.readyState === ws.OPEN && !isRevoked()
  const gone = () => ws.close(BROWSER_WS_UNKNOWN_PAGE, 'unknown page')
  let screen: ReturnType<BrowserScreens['attach']>
  try {
    const viewer = {
      frame: (b: Uint8Array) => void (open() && ws.send(b, { binary: true })),
      message: (m: BrowserScreenMessage) => void (open() && ws.send(JSON.stringify(m))),
      bufferedAmount: () => ws.bufferedAmount,
      gone,
      files,
      arrives,
    }
    screen = screens.attach(pageId ?? '', viewer, device)
  } catch (e) {
    if (!(e instanceof BrowserError)) throw e
    return gone()
  }
  ws.on('message', (raw, binary) => {
    if (binary || !open()) return
    let m: ReturnType<typeof BrowserScreenInput.safeParse>
    try {
      m = BrowserScreenInput.safeParse(JSON.parse(String(raw)))
    } catch {
      return
    }
    // Drop input of the wrong shape. It may contain typed text, so it is not logged.
    if (m.success) screen.input(m.data)
  })
  ws.once('close', () => screen.close())
}
