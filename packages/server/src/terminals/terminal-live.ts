import type { terminalImages } from './terminal-images.js'
import { isDeepStrictEqual } from 'node:util'
import { resolveTerminalChat, type OrcaConnection } from '@pitter/orca-client'
import type { ClientMessage, ServerMessage, TerminalConversation } from '@pitter/protocol'
import { isPitterTerminal } from '../shared/terminal-id.js'

type Watch = Extract<ClientMessage, { type: 'terminal.watchChat' }>
type Ref = Pick<Watch, 'hostId' | 'terminalId'>
const key = ({ hostId, terminalId }: Ref) => JSON.stringify([hostId, terminalId])

/** Keeps only one subscription per pane for each socket. A connection that finishes late cannot overwrite a newer subscription. */
export function terminalWatches(
  connection: (hostId: string) => OrcaConnection,
  capabilities: (hostId: string) => readonly string[],
  send: (message: ServerMessage) => void,
  connected: () => boolean,
  images?: ReturnType<typeof terminalImages>,
) {
  const active = new Map<string, { id: string; close(): void }>()
  const stop = (ref: Ref, id?: string) => {
    const k = key(ref)
    const prev = active.get(k)
    if (!prev || (id !== undefined && prev.id !== id)) return
    active.delete(k)
    prev.close()
  }
  const start = async (m: Watch) => {
    const { hostId, terminalId, watchId, binding, source } = m
    const k = key(m)
    stop(m)
    let subscription: { close(): void } | undefined
    const entry = { id: watchId, close: () => subscription?.close() }
    active.set(k, entry)
    const current = () => active.get(k) === entry && connected()
    let previous: TerminalConversation['items']
    const emit = (conversation: TerminalConversation | null, replace = false) => {
      if (!current()) return
      const items = conversation?.items
      const firstId = items?.[0]?.id
      const from = !replace && firstId ? (previous?.findIndex((row) => row.id === firstId) ?? -1) : -1
      let count = 0
      if (previous && items && from >= 0) {
        while (count < items.length && isDeepStrictEqual(previous[from + count], items[count])) count++
      }
      previous = items
      const base = { v: 1, type: 'terminal.liveChat', hostId, terminalId, watchId, replace } as const
      if (count && firstId && items && conversation)
        send({ ...base, reuse: { from, count, firstId }, conversation: { ...conversation, items: items.slice(count) } })
      else send({ ...base, conversation })
    }
    const end = () => {
      if (active.get(k) !== entry) return
      emit(null)
      stop(m)
    }
    try {
      const caps = capabilities(hostId)
      if (
        isPitterTerminal(terminalId) ||
        !caps.includes('terminal.agent-id.v1') ||
        !caps.includes('terminal.send-approval-guard.v1')
      )
        return end()
      const conn = connection(hostId)
      const resolved = await resolveTerminalChat(conn, terminalId)
      if (!current()) return
      if (
        !resolved ||
        resolved.target.sessionId !== binding.sessionId ||
        resolved.target.incarnation !== binding.incarnation ||
        connection(hostId) !== conn
      )
        return end()
      subscription = resolved.watch(source, {
        page: (page, replace) => {
          if (!current()) return
          if (connection(hostId) !== conn || page.source !== source) return end()
          emit(images ? images.register(m, conn, page, replace) : page, replace)
        },
        end,
      })
      if (!current()) subscription.close()
    } catch {
      end()
    }
  }
  return {
    start,
    stop,
    close() {
      const subs = [...active.values()]
      active.clear()
      for (const entry of subs) entry.close()
    },
  }
}
