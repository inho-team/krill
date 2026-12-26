import { randomUUID } from 'node:crypto'
import { imagePath, resolveTerminalChat, type OrcaConnection } from '@pitter/orca-client'
import type { AgentImage, TerminalConversation } from '@pitter/protocol'

type Ref = { hostId: string; terminalId: string }
type Entry = Ref & {
  key: string
  conn: OrcaConnection
  sessionId: string
  incarnation: string
  agent: string
  source: string
  paths: string[]
  connected: () => boolean
}
type Hosts = { connection(id: string): OrcaConnection }
// The body is delivered only over a separate HTTP request so it does not hold up terminal output on the WebSocket.
const byServer = new WeakMap<Hosts, Map<string, Entry>>()
export function terminalImages(hosts: Hosts, connected: () => boolean) {
  const registry = byServer.get(hosts) ?? new Map<string, Entry>()
  byServer.set(hosts, registry)
  const rows = new Map<string, Entry>()
  function remove(id: string) {
    const old = rows.get(id)
    if (old) registry.delete(old.key)
    rows.delete(id)
  }
  function clear(ref?: Ref) {
    for (const [id, row] of rows)
      if (!ref || (row.hostId === ref.hostId && row.terminalId === ref.terminalId)) remove(id)
  }
  function register(
    { hostId, terminalId }: Ref,
    conn: OrcaConnection,
    page: TerminalConversation,
    replace = false,
  ): TerminalConversation {
    const { source, sessionId, incarnation, agent } = page
    if (!connected() || !source || !page.items) return page
    for (const [id, r] of rows) {
      if (
        r.hostId === hostId &&
        r.terminalId === terminalId &&
        (replace ||
          r.conn !== conn ||
          r.source !== source ||
          r.incarnation !== incarnation ||
          r.sessionId !== sessionId ||
          r.agent !== agent)
      )
        remove(id)
    }
    const items = page.items.map((item) => {
      const id = JSON.stringify([hostId, terminalId, item.id])
      if (!item.images) {
        if (rows.has(id)) remove(id)
        return item
      }
      const paths = Array.from({ length: item.images }, (_, i) => imagePath(item, i) ?? '')
      const old = rows.get(id)
      if (old && old.paths.length === paths.length && old.paths.every((p, i) => p === paths[i]))
        return { ...item, imageKey: old.key }
      remove(id)
      if (!paths.some(Boolean)) return { ...item, images: 0 }
      const key = randomUUID()
      const entry = { hostId, terminalId, key, conn, sessionId, incarnation, agent, source, paths, connected }
      rows.set(id, entry)
      registry.set(key, entry)
      if (rows.size > 1024) remove(rows.keys().next().value!)
      return { ...item, imageKey: key }
    })
    return { ...page, items }
  }
  return { register, clear }
}

export async function terminalImage(
  hosts: Hosts,
  hostId: string,
  key: string,
  index: number,
  signal: AbortSignal,
): Promise<AgentImage> {
  const registry = byServer.get(hosts)
  const row = registry?.get(key)
  const path = row?.paths[index]
  if (!row || !path || row.hostId !== hostId) return { ok: false }
  const current = () =>
    !signal.aborted && row.connected() && registry?.get(key) === row && hosts.connection(hostId) === row.conn
  try {
    if (!current()) return { ok: false }
    const resolved = await resolveTerminalChat(row.conn, row.terminalId)
    if (
      !resolved ||
      !current() ||
      resolved.target.sessionId !== row.sessionId ||
      resolved.target.incarnation !== row.incarnation ||
      resolved.target.agent !== row.agent
    )
      return { ok: false }
    const image = await resolved.readImage(row.source, path, signal)
    if (current()) return image
  } catch {
    // Do not pass paths or remote errors to the web.
  }
  return { ok: false }
}
