// 페이지마다, 패스키를 기다리는 프레임을 안다.
// orca의 main/browser/webauthn/browser-passkey-{requests,guest-index,notice-throttle}.ts에서 옮겨 줄여 썼다.
import { webFrameMain, type WebContents, type WebFrameMain } from 'electron'
import type { BrowserPage } from '@pitter/protocol'
import { PASSKEY_CANCEL, PASSKEY_PENDING } from './channels.js'

type Waiting = NonNullable<BrowserPage['passkey']>
/** 요청과 취소를 되풀이하는 페이지가 화면을 쉬지 않고 바꾸지 못하게 한다. */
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
    // 사라지는 프레임이 알리면 senderFrame이 없다. 알리기 전에 함께 정리된다.
    if (f && pending === true) frames.set(f.frameTreeNodeId, f)
    else if (f) frames.delete(f.frameTreeNodeId)
    changed()
  })
  // 새 문서는 앞 문서의 요청을 잇지 않는다.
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
    /** 화면에 알린 요청. */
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

/** 물은 곳이 페이지와 다르면(로그인 창을 넣은 사이트) 물은 곳을 연다. */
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
/** USB 보안 키. 다른 HID 장치는 내주지 않는다. */
export const isSecurityKey = (device: unknown): device is Electron.HIDDevice => {
  const all = (device as { collections?: unknown } | null)?.collections
  return Array.isArray(all) && all.some((c: { usagePage?: unknown } | null) => c?.usagePage === FIDO_USAGE_PAGE)
}
export const mayUseKey = (permission: string, origin: string | undefined) => permission === 'hid' && isSafe(origin)
