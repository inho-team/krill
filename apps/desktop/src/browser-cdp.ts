import type { BrowserHost } from '@pitter/server'
import type { Debugger, WebContents } from 'electron'

type Cdp = Awaited<ReturnType<BrowserHost['cdp']>>
type Dbg = Pick<Debugger, 'sendCommand' | 'on' | 'off'>
/** 페이지를 띄운 WebContentsView. 닫히기 시작하면 webContents가 먼저 사라진다. */
export type PageView = { readonly webContents: Pick<WebContents, 'isDestroyed'> & { debugger: Dbg } }
/** 세션마다 부모와, 답을 기다리는 명령. */
type Sessions = Map<string, { parent: string; waiting: Set<(e: Error) => void> }>

/**
 * 페이지가 아직 열려 있는지. 닫히는 동안에는 isDestroyed()가 거짓이고 detach도 오지 않은 때가 있는데,
 * 그때 디버거에 명령을 보내면 앱이 죽는다. 뷰에서 사라졌는지까지 본다.
 */
export const isOpen = (view: PageView, wc: PageView['webContents'] | undefined): boolean =>
  !!wc && view.webContents === wc && !wc.isDestroyed()

const known = new WeakMap<Dbg, Sessions>()

/**
 * Electron은 사라진 iframe에 이미 보낸 명령에 답하지 않는다(디버거를 뗄 때에야 실패한다).
 * 그 답을 기다리느라 디버거를 떼지 못하는 일이 없게, 세션이 끝나면 바로 실패시킨다.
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
    // 여기서 바로 실패시키면, 기다리던 코드가 Electron이 이 소식을 전하는 도중에 다음 명령을 보낸다.
    // 탭이 닫히는 중이면 그 명령이 해제된 디버거에 닿아 앱이 죽는다. 다 전한 뒤에 실패시킨다.
    setImmediate(() => {
      for (const fail of s.waiting) fail(new Error('iframe이 사라졌다'))
    })
    // 안쪽 iframe의 끝은 따로 알려 오지 않을 수 있다.
    for (const [child, { parent }] of all) if (parent === id) end(child)
  }
  dbg.on('message', (_e, method, p: { sessionId: string }, parent) => {
    if (method === 'Target.attachedToTarget') all.set(p.sessionId, { parent, waiting: new Set() })
    if (method === 'Target.detachedFromTarget') end(p.sessionId)
  })
  // 떼면 Electron이 남은 명령을 스스로 실패시킨다.
  dbg.on('detach', () => all.clear())
  return all
}

/** 끝나지 않는 로딩을 기다리는 시간. 이런 페이지도 iframe은 대개 다 열려 있다. */
const LOAD_MS = 10_000

/** 로딩 중이면 끝날 때까지의 기다림. */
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
      if (!isOpen(view, wc)) return Promise.reject(new Error('페이지가 닫혔다'))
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
