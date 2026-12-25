import type { ChatIdentity } from '../api/store.js'
import type { Translate } from '../i18n/index.js'
import type { AgentItem, TerminalConversation } from '@pitter/protocol'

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

// 명령을 처리한 TUI는 대화에 사용자 행을 남기지 않기도 한다.
// 시각이 없는 호스트에서는 전송 직전 행으로 명령 위치를 찾는다.
export type TerminalCommand = {
  id: string
  text: string
  sentAt: number
  after: string | undefined
}

export function commandRows(
  rows: AgentItem[],
  commands: readonly TerminalCommand[] | undefined,
  t: Translate,
  pending: readonly AgentItem[] = [],
) {
  if (!commands?.length) {
    const items = pending.length ? [...rows, ...pending] : rows
    return { items, recall: items, atClearBoundary: false }
  }
  const items: AgentItem[] = []
  const recall: AgentItem[] = []
  const positions = commands.map((command) => {
    if (command.after === undefined) return 0
    const anchor = rows.findIndex((row) => row.id === command.after)
    if (anchor >= 0) return anchor + 1
    const newer = rows.findIndex((row) => row.observedAt !== undefined && row.observedAt > command.sentAt)
    if (newer >= 0) return newer
    return rows.at(-1)?.observedAt !== undefined ? rows.length : 0
  })
  const clear = commands.findLastIndex((c) => c.text.split(/\s/, 1)[0] === '/clear')
  // 최신 페이지 전체가 명령 뒤에 생겼다면 이전 페이지도 계속 읽을 수 있다.
  const start = clear < 0 ? 0 : positions[clear]!
  let index = start
  const appendUntil = (end: number) => {
    while (index < end) {
      const row = rows[index++]!
      items.push(row)
      recall.push(row)
    }
  }
  let sent = 0
  const appendPending = (before: number) => {
    while (sent < pending.length && (pending[sent]!.observedAt ?? 0) <= before) {
      const item = pending[sent++]!
      items.push(item)
      recall.push(item)
    }
  }
  for (const [i, command] of commands.entries()) {
    if (i >= clear) appendUntil(positions[i]!)
    appendPending(command.sentAt)
    const row = { id: command.id, revision: 0, observedAt: command.sentAt }
    // 같은 명령이 대화에도 남으면 실행 표시와 사용자 말풍선으로 두 번 그리지 않는다.
    const echo = rows[index]
    if (
      i >= clear &&
      echo?.kind === 'user' &&
      !echo.excludeFromRecall &&
      !echo.files?.length &&
      echo.text?.trim() === command.text
    ) {
      index++
      recall.push(echo)
    } else recall.push({ ...row, kind: 'user', text: command.text })
    items.push({ ...row, kind: 'status', text: t('term.ran', { command: command.text }) })
  }
  appendUntil(rows.length)
  appendPending(Infinity)
  return { items, recall, atClearBoundary: start > 0 }
}
