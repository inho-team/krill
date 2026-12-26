import { UNLOCK_HEADER, type BrowserAct, type BrowserMine, type BrowserPage } from '@pitter/protocol'
import { call, RequestFailed, type Credentials, type Fetch } from './api'

/** Waking a sleeping tab, or detaching the page to return it, takes time. */
const MOVE_MS = 30_000

/**
 * My browser tabs on the computer. token comes from opening the admin lock. Without it only the tabs this phone borrowed are visible, and borrowed tabs work without a token.
 * The change notice (browser.changed) has no content of my tabs, so screens read again.
 */
export function myTabs(doFetch: Fetch, c: Credentials) {
  const send = async <T>(path: string, key: string, init: Parameters<typeof call>[3] = {}, token?: string) => {
    const headers: Record<string, string> = token ? { [UNLOCK_HEADER]: token } : {}
    const at = `/api/v1/browser/${path}`
    const v = await call(doFetch, c.origin, at, { token: c.token, headers, timeoutMs: MOVE_MS, ...init })
    if (typeof v !== 'object' || v === null || !(key in v)) throw new RequestFailed('refused')
    return v as T
  }
  const post = (body?: unknown) => ({ method: 'POST', ...(body === undefined ? {} : { body }) })
  const mine = (id: string) => `mine/${encodeURIComponent(id)}`
  const page = (id: string) => `pages/${encodeURIComponent(id)}`
  const done = async (path: string, init: Parameters<typeof call>[3], token?: string) =>
    void (await send(path, 'ok', init, token))
  return {
    list: (token?: string) => send<BrowserMine>('mine', 'pages', {}, token),
    /** Opens a new tab that this phone uses right away. Text that is not an address is searched for. */
    open: async (token: string, url: string) =>
      (await send<{ page: BrowserPage }>('mine', 'page', post({ url, typed: true }), token)).page,
    /** Reopens the last closed tab. null if there is none. */
    reopen: async (token: string) =>
      (await send<{ page: BrowserPage | null }>('mine/reopen', 'page', post(), token)).page,
    take: (token: string, id: string) => done(`${mine(id)}/take`, post(), token),
    giveBack: (id: string) => done(`${mine(id)}/return`, post()),
    close: (id: string, token?: string) => done(mine(id), { method: 'DELETE' }, token),
    navigate: (id: string, url: string) => done(`${page(id)}/navigate`, post({ url, typed: true })),
    back: (id: string) => done(`${page(id)}/back`, post()),
    reload: (id: string) => done(`${page(id)}/reload`, post()),
    act: (id: string, a: BrowserAct) => done(`${page(id)}/act`, post(a)),
  }
}
export type MyTabs = ReturnType<typeof myTabs>
