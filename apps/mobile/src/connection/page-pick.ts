import type { BrowserPickAt, BrowserPickStep, BrowserSend, PickedElement } from '@pitter/protocol'
import { call, type Credentials, type Fetch } from './api'

/** Picks the element at the pressed spot on a page this phone controls and sends it to a chat. */
export function pagePick(doFetch: Fetch, c: Credentials) {
  const post = (path: string, body: unknown) =>
    call(doFetch, c.origin, `/api/v1/browser/${path}`, { method: 'POST', token: c.token, timeoutMs: 30_000, body })
  const read = async (pageId: string, path: string, body: unknown) => {
    const v = await post(`pages/${encodeURIComponent(pageId)}/pick/${path}`, body)
    return (v as { element?: PickedElement | null } | undefined)?.element ?? undefined
  }
  return {
    /** undefined if there is nothing to pick at that spot. */
    at: (pageId: string, at: BrowserPickAt) => read(pageId, 'at', at),
    step: (pageId: string, step: BrowserPickStep) => read(pageId, 'step', step),
    send: async (m: BrowserSend) => void (await post('send', m)),
  }
}
export type PagePick = ReturnType<typeof pagePick>
