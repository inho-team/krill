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

/** 전환만으로 셸을 시작하거나 글을 보내지 않는다. 매번 현재 연결에서 대상 칸을 다시 찾는다. */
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
    if ((action.files ?? []).length !== files.length) throw new Error('첨부 파일이 누락됐습니다.')
    return sendTerminalChat(conn, handle, action.binding, action.text, connected, files)
  }
  const resolved = await resolveTerminalChat(conn, handle)
  if (!resolved || !connected()) return null
  const { target, readPage } = resolved
  if (action.kind === 'probe') return probeConversation(conn, resolved, connected)
  if (target.sessionId !== action.binding.sessionId || target.incarnation !== action.binding.incarnation) return null
  // 이전 페이지를 요청했을 때 최근 100개로 대신하면 순서가 뒤섞인다.
  const page = await readPage(action.cursor).catch(() => null)
  if (!connected()) return null
  if (page) return { ...target, ...page }
  if (action.cursor || action.requireNative) throw new Error('이전 대화를 불러오지 못했습니다.')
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
  // 대화 ID가 있어도 제공자가 기록을 지원하지 않거나 경로가 아직 없을 수 있다.
  try {
    await readTerminalChat(conn, target.sessionId, 1)
    return connected() ? preview : null
  } catch {
    const page = await readPage().catch(() => null)
    return page && connected() ? preview : null
  }
}

function recentItems(entries: Awaited<ReturnType<typeof readTerminalChat>>['entries']) {
  // 최근 100행의 위치는 기록 교체 때 다시 쓰인다. 명령 직전 행과 새 대화를 구분한다.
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
