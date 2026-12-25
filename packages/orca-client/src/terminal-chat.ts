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

// Orca가 직접 처리하거나 작성창에서만 답할 수 있는 명령은 PTY로 전달하지 않는다.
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
  // Claude의 모델 선택기는 일반 명령 목록이 아니라 세션 옵션의 pickerCommand에 있다.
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

/** 같은 이름의 다른 칸이나 재시작한 프로세스의 대화를 이어 붙이지 않는다. */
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

// Orca는 에이전트 상태를 검사하는 전송에서 본문과 Enter를 한 번에 받지 않는다.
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
    throw new OrcaRpcError('terminal.send', 'input_rejected', send.refusedReason ?? '터미널이 입력을 받지 않았다.')
}

const pending = new WeakMap<OrcaConnection, Set<string>>()

async function withTerminalWriter<T>(conn: OrcaConnection, handle: string, write: () => Promise<T>) {
  const busy = pending.get(conn) ?? new Set<string>()
  if (busy.has(handle)) throw new Error('이 칸에 다른 메시지를 보내고 있습니다.')
  pending.set(conn, busy)
  busy.add(handle)
  try {
    return await write()
  } finally {
    busy.delete(handle)
  }
}

/** Esc를 보낼 때마다 같은 실행이 작업 중인지 확인한다. 입력이 불확실하면 반복하지 않는다. */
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
    // Orca에서 OpenCode만 확인 화면을 거친다. 그 사이 작업이 끝나거나 승인을 기다리면 멈춘다.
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
        throw new Error('전송 대상이 바뀌었거나 승인이 필요합니다. 터미널을 확인하세요.')
      return current
    }
    const target = await verify()
    // Codex는 한꺼번에 쓴 명령을 붙여넣은 본문으로 본다. 선택기만 한 키씩 보내고 각 키의 수락을 확인한다.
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
      if (outcome !== 'accepted') throw new Error('터미널 선택기를 열지 못했습니다.')
      return target
    }
    const { images, paste } = await terminalPastes(conn, target.agent, text, files, connected)
    if (!images.length && !paste) throw new Error('전송할 내용이 없습니다.')
    for (const image of images) {
      await verify()
      await guardedWrite(conn, handle, target.incarnation, { text: image })
    }
    if (paste) {
      if (images.length) await new Promise((resolve) => setTimeout(resolve, 300))
      if (files.length) await verify()
      await guardedWrite(conn, handle, target.incarnation, { text: paste })
    }
    // 원격 OS가 불명확하므로 느린 쪽인 ConPTY의 흡수 시간을 적용한다.
    await new Promise((resolve) => setTimeout(resolve, 50 + Math.ceil(Buffer.byteLength(paste) / 64)))
    await verify()
    try {
      await guardedWrite(conn, handle, target.incarnation, { enter: true })
    } catch (error) {
      // 본문을 쓴 뒤 제출 확인만 잃었다. Enter를 다시 보내지 않는다.
      if (target.agent === 'claude' && error instanceof SendOutcomeUnknown)
        throw new SendOutcomeUnknown('terminal.send', error, 'terminal-submit')
      throw error
    }
    return target
  })
}
