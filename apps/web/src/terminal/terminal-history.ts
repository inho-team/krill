import type { ChatIdentity } from '../api/store.js'
import type { Translate } from '../i18n/index.js'
import type { AgentItem, TerminalConversation } from '@pitter/protocol'

export function sameTerminal(a: ChatIdentity | null | undefined, b: ChatIdentity | null | undefined) {
  return !!a && !!b && a.sessionId === b.sessionId && a.incarnation === b.incarnation && a.agent === b.agent
}

// Keeps rows read earlier even when the latest window moves on. If the two windows do not meet, there would be a gap, so reads again from the new window.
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

// A TUI that handled a command sometimes leaves no user row in the conversation.
// On hosts without timestamps, finds the command's place by the row right before sending.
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
  // If the whole latest page came after the command, earlier pages can still be read.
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
    // If the same command also remains in the conversation, it is not drawn twice as both a run mark and a user bubble.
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
