import { terminalChatTarget, readTerminalChat, sendTerminalChat, type OrcaConnection } from '@pitter/orca-client'
import type { AgentItem, TerminalChatAction, TerminalConversation } from '@pitter/protocol'

/** 전환만으로 셸을 시작하거나 글을 보내지 않는다. 매번 현재 연결에서 대상 칸을 다시 찾는다. */
export async function terminalConversation(
  conn: OrcaConnection,
  capabilities: readonly string[],
  handle: string,
  action: TerminalChatAction,
  connected: () => boolean,
): Promise<TerminalConversation | null> {
  if (!capabilities.includes('terminal.send-approval-guard.v1') || !capabilities.includes('terminal.agent-id.v1'))
    return null
  if (action.kind === 'send') return sendTerminalChat(conn, handle, action.binding, action.text, connected)
  const target = await terminalChatTarget(conn, handle)
  if (!target || !connected()) return null
  if (action.kind === 'probe') {
    // 대화 ID가 있어도 제공자가 기록을 지원하지 않거나 경로가 아직 없을 수 있다.
    try {
      await readTerminalChat(conn, target.sessionId, 1)
      return connected() ? target : null
    } catch {
      return null
    }
  }
  if (target.sessionId !== action.binding.sessionId || target.incarnation !== action.binding.incarnation) return null
  const { entries, limited } = await readTerminalChat(conn, target.sessionId)
  const items = entries.map((e, i): AgentItem => {
    const row = { id: String(i), revision: 0 }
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
    if (e.kind === 'message' && (e.role === 'user' || e.role === 'assistant')) return { ...row, kind: e.role, text }
    return { ...row, kind: 'status', text }
  })
  return { ...target, items, limited }
}
