import { UNLOCK_HEADER, type BrowserAct, type BrowserMine, type BrowserPage } from '@pitter/protocol'
import { call, RequestFailed, type Credentials, type Fetch } from './api'

/** 쉬던 탭을 깨우거나, 돌려주며 페이지를 떼느라 걸린다. */
const MOVE_MS = 30_000

/**
 * 컴퓨터의 내 브라우저 탭. token은 관리 잠금을 푼 표다. 표가 없으면 이 폰이 빌린 탭만 보이고, 빌린 탭은 표 없이도 쓴다.
 * 바뀌었다는 알림(browser.changed)에는 내 탭의 내용이 없어 화면이 다시 읽는다.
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
    /** 새 탭을 열어 이 폰이 바로 쓴다. 주소가 아닌 글이면 검색한다. */
    open: async (token: string, url: string) =>
      (await send<{ page: BrowserPage }>('mine', 'page', post({ url, typed: true }), token)).page,
    /** 마지막에 닫은 탭을 다시 연다. 없으면 null. */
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
