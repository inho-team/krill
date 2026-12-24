import type { ChatIdentity } from '../api/store.js'
import type { TerminalConversation } from '@pitter/protocol'

export function sameTerminal(a: ChatIdentity | null | undefined, b: ChatIdentity | null | undefined) {
  return !!a && !!b && a.sessionId === b.sessionId && a.incarnation === b.incarnation && a.agent === b.agent
}

// 최신 창이 밀려도 앞서 읽은 행은 남긴다. 두 창이 끊기면 중간에 공백이 생기므로 새 창부터 다시 읽는다.
export function mergeTerminalPage(
  prev: TerminalConversation | null,
  page: TerminalConversation,
  older: boolean,
): TerminalConversation {
  if (!prev || !sameTerminal(prev, page) || !page.source || prev.source !== page.source) return page
  const current = prev.items ?? []
  const incoming = page.items ?? []
  if (older) {
    const ids = new Set(current.map((i) => i.id))
    return {
      ...prev,
      beforeOffset: page.beforeOffset,
      limited: prev.limited || page.limited,
      items: [...incoming.filter((i) => !ids.has(i.id)), ...current],
    }
  }
  if (!page.beforeOffset || !incoming.length) return page
  const start = current.findIndex((i) => i.id === incoming[0]!.id)
  if (start <= 0) return page
  return {
    ...page,
    beforeOffset: prev.beforeOffset,
    limited: prev.limited || page.limited,
    items: [...current.slice(0, start), ...incoming],
  }
}
