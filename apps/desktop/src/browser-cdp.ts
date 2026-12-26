import type { BrowserHost } from '@pitter/server'
import type { Debugger, WebContents } from 'electron'

type Cdp = Awaited<ReturnType<BrowserHost['cdp']>>
type Dbg = Pick<Debugger, 'sendCommand' | 'on' | 'off'>
/** The WebContentsView showing the page. When it starts closing, webContents disappears first. */
export type PageView = { readonly webContents: Pick<WebContents, 'isDestroyed'> & { debugger: Dbg } }
/** For each session, its parent and the commands waiting for a reply. */
type Sessions = Map<string, { parent: string; waiting: Set<(e: Error) => void> }>

/**
 * Whether the page is still open. While it is closing there is a moment when isDestroyed() is false and detach has not arrived,
 * and sending a command to the debugger then crashes the app. So also check whether it is gone from the view.
 */
export const isOpen = (view: PageView, wc: PageView['webContents'] | undefined): boolean =>
  !!wc && view.webContents === wc && !wc.isDestroyed()

const known = new WeakMap<Dbg, Sessions>()

/**
 * Electron does not reply to commands already sent to an iframe that is gone (they fail only when the debugger is detached).
 * Fail them as soon as the session ends, so waiting for those replies does not keep the debugger from detaching.
 */
function sessionsOf(dbg: Dbg): Sessions {
  const old = known.get(dbg)
  if (old) return old
  const all: Sessions = new Map()
  known.set(dbg, all)
  const end = (id: string) => {
    const s = all.get(id)
    if (!s) return
    all.delete(id)
    // If they failed right here, the waiting code would send its next command while Electron is still delivering this event.
    // If the tab is closing, that command reaches a freed debugger and the app crashes. Fail them after delivery is done.
    setImmediate(() => {
      for (const fail of s.waiting) fail(new Error('The iframe is gone'))
    })
    // The end of an inner iframe may not be reported separately.
    for (const [child, { parent }] of all) if (parent === id) end(child)
  }
  dbg.on('message', (_e, method, p: { sessionId: string }, parent) => {
    if (method === 'Target.attachedToTarget') all.set(p.sessionId, { parent, waiting: new Set() })
    if (method === 'Target.detachedFromTarget') end(p.sessionId)
  })
  // On detach, Electron fails the remaining commands itself.
  dbg.on('detach', () => all.clear())
  return all
}

/** How long to wait for a load that never finishes. Even on such pages the iframes are usually all open. */
const LOAD_MS = 10_000

/** If loading, the wait until it ends. */
export function loadedOf(wc: Pick<WebContents, 'isLoading' | 'on' | 'off'>, ms = LOAD_MS): Promise<void> | undefined {
  if (!wc.isLoading()) return undefined
  return new Promise((ok) => {
    const end = () => {
      clearTimeout(timer)
      wc.off('did-stop-loading', end)
      ok()
    }
    const timer = setTimeout(end, ms)
    wc.on('did-stop-loading', end)
  })
}

export function cdpOf(view: PageView): Cdp {
  const wc = view.webContents
  const dbg = wc.debugger
  const sessions = sessionsOf(dbg)
  return {
    send: (method, params = {}, sessionId) => {
      if (!isOpen(view, wc)) return Promise.reject(new Error('The page was closed'))
      const sent = dbg.sendCommand(method, params, sessionId)
      const waiting = sessionId === undefined ? undefined : sessions.get(sessionId)?.waiting
      if (!waiting) return sent
      return new Promise((ok, fail) => {
        waiting.add(fail)
        void sent.then(ok, fail).finally(() => waiting.delete(fail))
      })
    },
    on: (listener) => {
      const on = (_e: unknown, method: string, params: unknown, sessionId: string) =>
        listener(method, params, sessionId || undefined)
      dbg.on('message', on)
      return () => void dbg.off('message', on)
    },
  }
}
