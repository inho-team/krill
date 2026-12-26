// Knows, for each page, which frames are waiting for a passkey.
// Ported and shortened from orca's main/browser/webauthn/browser-passkey-{requests,guest-index,notice-throttle}.ts.
import { webFrameMain, type WebContents, type WebFrameMain } from 'electron'
import type { BrowserPage } from '@pitter/protocol'
import { PASSKEY_CANCEL, PASSKEY_PENDING } from './channels.js'

type Waiting = NonNullable<BrowserPage['passkey']>
/** Keeps a page that repeats requests and cancels from changing the screen nonstop. */
const TELL_MS = 100

let last = 0

export function trackPasskeys(wc: WebContents, tell: (w: Waiting | null) => void) {
  const frames = new Map<number, WebFrameMain>()
  let told: Waiting | undefined
  let at = -Infinity
  let timer: NodeJS.Timeout | undefined

  const prune = () => {
    for (const [node, f] of frames) if (f.isDestroyed() || f.detached) frames.delete(node)
  }
  const publish = () => {
    clearTimeout(timer)
    timer = undefined
    prune()
    const from = frames.values().next().value?.origin
    if (from === told?.from) return
    at = performance.now()
    told = from === undefined ? undefined : { id: `k${++last}`, from }
    tell(told ?? null)
  }
  const changed = () => {
    if (timer) return
    const left = at + TELL_MS - performance.now()
    if (left <= 0) publish()
    else timer = setTimeout(publish, left)
  }

  wc.ipc.on(PASSKEY_PENDING, (e, pending: unknown) => {
    const f = e.senderFrame
    // senderFrame is missing when a disappearing frame reports. It is cleaned up together before reporting.
    if (f && pending === true) frames.set(f.frameTreeNodeId, f)
    else if (f) frames.delete(f.frameTreeNodeId)
    changed()
  })
  // A new document does not carry on the previous document's requests.
  wc.on('did-frame-navigate', (_e, _url, _code, _status, main, processId, routingId) => {
    if (!frames.size) return
    const f = main ? undefined : webFrameMain.fromId(processId, routingId)
    if (main) frames.clear()
    else if (f) frames.delete(f.frameTreeNodeId)
    changed()
  })
  wc.on('render-process-gone', () => {
    frames.clear()
    changed()
  })
  wc.once('destroyed', () => clearTimeout(timer))

  return {
    /** Requests reported to the screen. */
    get waiting(): Waiting | undefined {
      return told
    },
    cancel: () => {
      prune()
      for (const f of frames.values()) f.send(PASSKEY_CANCEL)
    },
    forget: () => {
      frames.clear()
      publish()
    },
  }
}
export type Passkeys = ReturnType<typeof trackPasskeys>

/** If the asker differs from the page (a site that embeds a login frame), opens the asker. */
export function passkeyUrl(pageUrl: string, from: string): string {
  const asked = URL.parse(from)
  if (!asked || !/^https?:$/.test(asked.protocol)) return pageUrl
  return URL.parse(pageUrl)?.origin === asked.origin ? pageUrl : asked.origin
}

const FIDO_USAGE_PAGE = 0xf1d0
const isSafe = (origin: string | undefined) => {
  const at = URL.parse(origin ?? '')
  return !!at && (at.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(at.hostname))
}
/** USB security keys. Other HID devices are not given out. */
export const isSecurityKey = (device: unknown): device is Electron.HIDDevice => {
  const all = (device as { collections?: unknown } | null)?.collections
  return Array.isArray(all) && all.some((c: { usagePage?: unknown } | null) => c?.usagePage === FIDO_USAGE_PAGE)
}
export const mayUseKey = (permission: string, origin: string | undefined) => permission === 'hid' && isSafe(origin)
