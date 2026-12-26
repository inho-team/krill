import type { BrowserPickAt, BrowserPickStep, BrowserSend, PickedElement } from '@pitter/protocol'
import { call, type Credentials, type Fetch } from './api'

/** 이 폰이 조작하는 페이지에서 누른 자리의 요소를 고르고 채팅에 보낸다. */
export function pagePick(doFetch: Fetch, c: Credentials) {
  const post = (path: string, body: unknown) =>
    call(doFetch, c.origin, `/api/v1/browser/${path}`, { method: 'POST', token: c.token, timeoutMs: 30_000, body })
  const read = async (pageId: string, path: string, body: unknown) => {
    const v = await post(`pages/${encodeURIComponent(pageId)}/pick/${path}`, body)
    return (v as { element?: PickedElement | null } | undefined)?.element ?? undefined
  }
  return {
    /** 그 자리에 고를 것이 없으면 undefined. */
    at: (pageId: string, at: BrowserPickAt) => read(pageId, 'at', at),
    step: (pageId: string, step: BrowserPickStep) => read(pageId, 'step', step),
    send: async (m: BrowserSend) => void (await post('send', m)),
  }
}
export type PagePick = ReturnType<typeof pagePick>
