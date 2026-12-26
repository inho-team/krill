import { terminalPastes, type TerminalFile } from './terminal-attachments.js'
import { orca } from './orca-runtime.js'
import type { AgentCommand, TerminalBinding } from '@pitter/protocol'
import { watchTerminalPage, type LiveSink } from './terminal-live.js'
import { readTerminalImage, readTerminalPage } from './terminal-history.js'
import * as z from 'zod'
import { OrcaRpcError, SendOutcomeUnknown, transportError } from './errors.js'
import { callOrca, type OrcaConnection } from './rpc.js'
import { readAgent } from './agent-messages.js'
import { listOpenAgents } from './open-agents.js'

// Commands that Orca handles itself, or that can only be answered in the composer, are not passed to the PTY.
export function terminalCommands(agent: string): AgentCommand[] {
  if (agent !== 'claude' && agent !== 'codex') return []
  const commands: AgentCommand[] = orca
    .getAgentSlashCommands(agent)
    .filter((row) => !row.orcaOwned && row.reply !== 'composer')
    .map((row) => ({
      kind: 'command',
      name: row.name,
      ...(row.description ? { description: row.description } : {}),
      ...(row.opensInTerminal || row.name === 'model' ? { opensInTerminal: true } : {}),
    }))
  // Claude's model picker is in pickerCommand of the session options, not in the ordinary command list.
  if (agent === 'claude' && !commands.some((c) => c.name === 'model'))
    commands.push({ kind: 'command', name: 'model', opensInTerminal: true })
  return commands
}

const Show = z.object({
  terminal: z.object({
    handle: z.string(),
    worktreeId: z.string(),
    tabId: z.string(),
    leafId: z.string(),
    ptyId: z.string().nullish(),
    incarnationId: z.string().nullish(),
    connected: z.boolean(),
    writable: z.boolean(),
    orphaned: z.boolean().optional(),
    verdict: z.string().optional(),
    agentIdentity: z.string().optional(),
  }),
})
const Send = z.object({
  send: z.object({
    accepted: z.boolean(),
    refusedReason: z.string().optional(),
    writeSettlement: z
      .object({
        outcome: z.enum(['accepted', 'refused', 'unverifiable']),
        bytesHandedToTransport: z.boolean().optional(),
      })
      .optional(),
  }),
})

/** Does not join on the conversation of another pane with the same name or of a restarted process. */
export async function resolveTerminalChat(conn: OrcaConnection, handle: string) {
  const { terminal: t } = await callOrca(conn, 'terminal.show', { terminal: handle }, Show)
  if (
    t.handle !== handle ||
    !t.connected ||
    !t.writable ||
    t.orphaned ||
    !t.ptyId ||
    !t.incarnationId ||
    (t.verdict !== undefined && t.verdict !== 'live') ||
    !t.tabId ||
    t.tabId.includes(':') ||
    !t.leafId
  )
    return null
  const { agents, truncated } = await listOpenAgents(conn)
  if (truncated) return null
  const matches = agents.filter(
    (a) => a.kind === 'terminal' && a.worktreeId === t.worktreeId && a.paneKey === t.tabId + ':' + t.leafId,
  )
  const a = matches[0]
  if (matches.length !== 1 || !a?.sessionId || !a.agent || (t.agentIdentity && t.agentIdentity !== a.agent)) return null
  const target = { sessionId: a.sessionId, incarnation: t.incarnationId, agent: a.agent, status: a.status }
  return {
    target,
    readImage: (source: string, path: string, signal: AbortSignal) =>
      readTerminalImage(conn, t, target, source, path, signal),
    watch: (source: string, sink: LiveSink) => watchTerminalPage(conn, t, target, source, sink),
    readPage: (cursor?: { source: string; beforeOffset: number }) => readTerminalPage(conn, t, target, cursor),
  }
}

export async function terminalChatTarget(conn: OrcaConnection, handle: string) {
  return (await resolveTerminalChat(conn, handle))?.target ?? null
}

export function readTerminalChat(conn: OrcaConnection, sessionId: string, limit = 100) {
  return readAgent(conn, { id: sessionId, limit, terminalOnly: true })
}

// When sending with an agent state check, Orca does not take the body and Enter at once.
async function guardedWrite(
  conn: OrcaConnection,
  handle: string,
  incarnation: string,
  payload: { text: string } | { enter: true },
) {
  const { send } = await callOrca(
    conn,
    'terminal.send',
    {
      terminal: handle,
      expectedIncarnationId: incarnation,
      ...payload,
      requireAgentStatus: 'sendable',
      requireWriteSettlement: true,
      client: { type: 'desktop', id: 'pitter-terminal-chat' },
    },
    Send,
    { timeoutMs: 30000 },
  ).catch((e: unknown) => {
    if (e instanceof OrcaRpcError) throw e
    throw transportError('terminal.send', e)
  })
  if (send.writeSettlement?.outcome === 'unverifiable' && send.writeSettlement.bytesHandedToTransport)
    throw new SendOutcomeUnknown('terminal.send', send.writeSettlement)
  if (!send.accepted || send.writeSettlement?.outcome !== 'accepted')
    throw new OrcaRpcError(
      'terminal.send',
      'input_rejected',
      send.refusedReason ?? 'The terminal did not accept the input.',
    )
}

const pending = new WeakMap<OrcaConnection, Set<string>>()

async function withTerminalWriter<T>(conn: OrcaConnection, handle: string, write: () => Promise<T>) {
  const busy = pending.get(conn) ?? new Set<string>()
  if (busy.has(handle)) throw new Error('Another message is being sent to this pane.')
  pending.set(conn, busy)
  busy.add(handle)
  try {
    return await write()
  } finally {
    busy.delete(handle)
  }
}

/** Before each Esc, checks that the same run is still working. If the input is uncertain, it is not repeated. */
export function stopTerminalChat(
  conn: OrcaConnection,
  handle: string,
  binding: TerminalBinding,
  agent: string,
  connected: () => boolean,
) {
  return withTerminalWriter(conn, handle, async () => {
    const escape = async () => {
      const current = await terminalChatTarget(conn, handle)
      if (
        !connected() ||
        current?.sessionId !== binding.sessionId ||
        current.incarnation !== binding.incarnation ||
        current.agent !== agent
      )
        return null
      if (current.status === 'working') await guardedWrite(conn, handle, binding.incarnation, { text: '\x1b' })
      return current
    }
    const target = await escape()
    // In Orca only OpenCode goes through a confirmation screen. If the work ends or waits for approval meanwhile, this stops.
    if (target?.status !== 'working' || agent !== 'opencode') return target
    await new Promise((resolve) => setTimeout(resolve, 1000))
    return escape()
  })
}

export async function sendTerminalChat(
  conn: OrcaConnection,
  handle: string,
  binding: TerminalBinding,
  text: string,
  connected: () => boolean,
  files: readonly TerminalFile[] = [],
) {
  return withTerminalWriter(conn, handle, async () => {
    const verify = async () => {
      const current = await terminalChatTarget(conn, handle)
      if (
        !connected() ||
        current?.sessionId !== binding.sessionId ||
        current.incarnation !== binding.incarnation ||
        current.status === 'attention'
      )
        throw new Error('The target has changed or needs approval. Check the terminal.')
      return current
    }
    const target = await verify()
    // Codex treats a command written all at once as pasted text. Only the picker is sent one key at a time, confirming that each key was accepted.
    if (!files.length && target.agent === 'codex' && (text === '/model' || text === '/permissions')) {
      const outcome = await orca.typeAgentTuiCommand({
        command: text,
        write: async (key) => {
          const current = await verify()
          if (current.agent !== target.agent || current.status !== 'idle') return 'rejected'
          await guardedWrite(conn, handle, target.incarnation, key === '\r' ? { enter: true } : { text: key })
          return 'accepted'
        },
      })
      if (outcome !== 'accepted') throw new Error('Could not open the terminal picker.')
      return target
    }
    const { images, paste } = await terminalPastes(conn, target.agent, text, files, connected)
    if (!images.length && !paste) throw new Error('There is nothing to send.')
    for (const image of images) {
      await verify()
      await guardedWrite(conn, handle, target.incarnation, { text: image })
    }
    if (paste) {
      if (images.length) await new Promise((resolve) => setTimeout(resolve, 300))
      if (files.length) await verify()
      await guardedWrite(conn, handle, target.incarnation, { text: paste })
    }
    // The remote OS is uncertain, so the absorption time of the slower one, ConPTY, is used.
    await new Promise((resolve) => setTimeout(resolve, 50 + Math.ceil(Buffer.byteLength(paste) / 64)))
    await verify()
    try {
      await guardedWrite(conn, handle, target.incarnation, { enter: true })
    } catch (error) {
      // Only the submit confirmation was lost after the body was written. Enter is not sent again.
      if (target.agent === 'claude' && error instanceof SendOutcomeUnknown)
        throw new SendOutcomeUnknown('terminal.send', error, 'terminal-submit')
      throw error
    }
    return target
  })
}
