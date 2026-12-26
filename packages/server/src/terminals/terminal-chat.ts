import { createHash } from 'node:crypto'
import {
  terminalCommands,
  resolveTerminalChat,
  readTerminalChat,
  sendTerminalChat,
  stopTerminalChat,
  type OrcaConnection,
} from '@pitter/orca-client'
import type { AgentItem, TerminalChatAction, TerminalConversation } from '@pitter/protocol'

function supportsTerminalChat(capabilities: readonly string[]) {
  return capabilities.includes('terminal.send-approval-guard.v1') && capabilities.includes('terminal.agent-id.v1')
}

/** Switching alone does not start a shell or send text. Finds the target pane again on the current connection every time. */
export async function terminalConversation(
  conn: OrcaConnection,
  capabilities: readonly string[],
  handle: string,
  action: TerminalChatAction,
  connected: () => boolean,
  files: { name: string; bytes: Buffer }[] = [],
): Promise<TerminalConversation | null> {
  if (!supportsTerminalChat(capabilities)) return null
  if (action.kind === 'stop') return stopTerminalChat(conn, handle, action.binding, action.agent, connected)
  if (action.kind === 'send') {
    if ((action.files ?? []).length !== files.length) throw new Error('Attached files are missing.')
    return sendTerminalChat(conn, handle, action.binding, action.text, connected, files)
  }
  const resolved = await resolveTerminalChat(conn, handle)
  if (!resolved || !connected()) return null
  const { target, readPage } = resolved
  if (action.kind === 'probe') return probeConversation(conn, resolved, connected)
  if (target.sessionId !== action.binding.sessionId || target.incarnation !== action.binding.incarnation) return null
  // If an earlier page was requested, answering with the latest 100 would mix up the order.
  const page = await readPage(action.cursor).catch(() => null)
  if (!connected()) return null
  if (page) return { ...target, ...page }
  if (action.cursor || action.requireNative) throw new Error('Could not load the earlier conversation.')
  const { entries, limited } = await readTerminalChat(conn, target.sessionId)
  if (!connected()) return null
  return { ...target, items: recentItems(entries), limited }
}

async function probeConversation(
  conn: OrcaConnection,
  { target, readPage }: NonNullable<Awaited<ReturnType<typeof resolveTerminalChat>>>,
  connected: () => boolean,
) {
  const preview = { ...target, commands: terminalCommands(target.agent) }
  // Even with a conversation ID, the provider may not support history or the path may not exist yet.
  try {
    await readTerminalChat(conn, target.sessionId, 1)
    return connected() ? preview : null
  } catch {
    const page = await readPage().catch(() => null)
    return page && connected() ? preview : null
  }
}

function recentItems(entries: Awaited<ReturnType<typeof readTerminalChat>>['entries']) {
  // The positions of the last 100 lines are rewritten when the record is replaced. Tell the line right before the command apart from a new conversation.
  const counts = new Map<string, number>()
  return entries.map((e): AgentItem => {
    const key = createHash('sha256').update(JSON.stringify(e)).digest('hex')
    const ordinal = counts.get(key) ?? 0
    counts.set(key, ordinal + 1)
    const row = { id: key + ':' + ordinal, revision: 0 }
    if (e.kind === 'tool')
      return {
        ...row,
        kind: 'tool',
        tool: {
          name: e.name,
          input: '',
          state:
            e.state === 'interrupted'
              ? 'interrupted'
              : e.state === 'running'
                ? 'running'
                : e.state === 'failed' || e.state === 'error'
                  ? 'failed'
                  : 'completed',
        },
      }
    const text = e.text + (e.shortened ? '…' : '')
    if (e.kind === 'message' && (e.role === 'user' || e.role === 'assistant'))
      return {
        ...row,
        kind: e.role,
        text,
        ...(e.role === 'user' && e.shortened ? { excludeFromRecall: true as const } : {}),
      }
    return { ...row, kind: 'status', text }
  })
}
