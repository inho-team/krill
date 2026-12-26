import { splitReferences } from './agent-files.js'
import { withImages, readChatImage } from './chat-image.js'
import { createHash } from 'node:crypto'
import { withoutCalls, type AgentItem, type TerminalConversation } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

// Even if an older host omits the choice info, the conversation history is still read.
const label = z.string().trim().min(1).max(256).optional().catch(undefined)
const Tab = z.object({
  type: z.literal('terminal'),
  parentTabId: z.string(),
  leafId: z.string(),
  ptyId: z.string(),
  incarnationId: z.string(),
  agentStatus: z.object({
    agentType: z.string(),
    model: label,
    state: z.string().optional(),
    orcaSessionId: z.string(),
    providerSession: z.object({ effort: label, id: z.string().min(1), transcriptPath: z.string().optional() }),
  }),
})
export const Page = z.object({
  hasMore: z.boolean(),
  beforeOffset: z.int().nonnegative(),
  messages: z.array(
    z.object({
      id: z.string().min(1),
      source: z.enum(['transcript', 'hook', 'scrape']).optional(),
      transcriptOffset: z.int().nonnegative().optional(),
      transcriptOrder: z.number().optional(),
      role: z.enum(['user', 'assistant', 'tool', 'reasoning', 'system']),
      from: z.unknown().optional(),
      asker: z.unknown().optional(),
      automationRun: z.unknown().optional(),
      shortened: z.boolean().optional(),
      timestamp: z.number().nullable(),
      blocks: z.array(
        z.object({
          type: z.string(),
          path: z.string().max(512).optional().catch(undefined),
          text: z.string().optional(),
          name: z.string().optional(),
          input: z.unknown().optional(),
          output: z.string().optional(),
          isError: z.boolean().optional(),
          state: z.string().optional(),
          callId: z.string().optional(),
        }),
      ),
    }),
  ),
})
export type Pane = { worktreeId: string; tabId: string; leafId: string; ptyId?: string | null }
export type Target = Pick<TerminalConversation, 'agent' | 'sessionId' | 'incarnation'>

// The provider's session ID and file path are neither accepted from the web nor returned to it.
export async function sourceFor(
  conn: OrcaConnection,
  pane: Pane,
  target: Target,
  signal?: AbortSignal,
): Promise<
  | {
      source: string
      sessionId: string
      transcriptPath?: string
      status?: TerminalConversation['status']
      options: Pick<TerminalConversation, 'model' | 'effort'>
    }
  | undefined
> {
  const frame = await callOrca(
    conn,
    'session.tabs.list',
    { worktree: 'id:' + pane.worktreeId },
    z.object({ worktree: z.string(), tabs: z.array(z.unknown()) }),
    { signal },
  )
  if (frame.worktree !== pane.worktreeId) return
  const matches = frame.tabs.flatMap((raw) => {
    const tab = Tab.safeParse(raw).data
    return tab && tab.parentTabId === pane.tabId && tab.leafId === pane.leafId ? [tab] : []
  })
  const tab = matches[0]
  if (
    matches.length !== 1 ||
    !tab ||
    tab.ptyId !== pane.ptyId ||
    tab.incarnationId !== target.incarnation ||
    tab.agentStatus.orcaSessionId !== target.sessionId ||
    tab.agentStatus.agentType !== target.agent
  )
    return
  const { id, transcriptPath } = tab.agentStatus.providerSession
  const source = createHash('sha256')
    .update(JSON.stringify([target.agent, id, transcriptPath]))
    .digest('hex')
  const state = tab.agentStatus.state
  const status =
    state === 'blocked' || state === 'waiting'
      ? 'attention'
      : state === 'working'
        ? 'working'
        : state === 'done'
          ? 'idle'
          : undefined
  const {
    model,
    providerSession: { effort },
  } = tab.agentStatus
  return {
    source,
    sessionId: id,
    transcriptPath,
    status,
    options: { ...(model ? { model } : {}), ...(effort ? { effort } : {}) },
  }
}

// Checks that the record and run that first registered the image are unchanged before and after the read.
export async function readTerminalImage(
  conn: OrcaConnection,
  pane: Pane,
  target: Target,
  expected: string,
  path: string,
  signal: AbortSignal,
) {
  const current = async () => !signal.aborted && (await sourceFor(conn, pane, target, signal))?.source === expected
  if (!(await current())) return { ok: false } as const
  const image = await readChatImage(conn, pane.worktreeId, path, signal)
  return image.ok && (await current()) ? image : ({ ok: false } as const)
}

export async function readTerminalPage(
  conn: OrcaConnection,
  pane: Pane,
  target: Target,
  cursor?: { source: string; beforeOffset: number },
) {
  const source = await sourceFor(conn, pane, target)
  if (!source || (cursor && cursor.source !== source.source)) return null
  const page = await callOrca(
    conn,
    'nativeChat.readSession',
    {
      agent: target.agent,
      sessionId: source.sessionId,
      transcriptPath: source.transcriptPath,
      limit: 200,
      beforeOffset: cursor?.beforeOffset,
      capabilities: { transcriptSourceOrder: 1 },
    },
    Page,
  )
  if (cursor && page.beforeOffset >= cursor.beforeOffset) return null
  const latest = await sourceFor(conn, pane, target)
  if (latest?.source !== source.source) return null
  const result = projectPage(page, source.source)
  return result && { ...result, ...latest.options }
}

type HistoryMessage = z.infer<typeof Page>['messages'][number]
type Block = HistoryMessage['blocks'][number]
type Row = Pick<AgentItem, 'id' | 'revision' | 'observedAt'>
type Clip = (text: string, limit: number) => string

function rowIdentity(m: HistoryMessage, i: number): Row {
  return {
    id: createHash('sha256')
      .update(JSON.stringify([m.id, i]))
      .digest('hex'),
    revision: 0,
    ...(m.timestamp !== null ? { observedAt: m.timestamp } : {}),
  }
}

function textKind(role: HistoryMessage['role']) {
  return role === 'system' || role === 'tool' ? 'status' : role
}

function messageImages(m: HistoryMessage) {
  const images = m.role === 'user' ? m.blocks.filter((b) => b.type === 'image-ref') : []
  const paths = images
    .slice(0, 32)
    .map((b) => (b.path && !/^\s*[a-z][a-z0-9+.-]+:|[\r\n\0]/i.test(b.path) ? b.path : ''))
  const limited = images.length > paths.length || paths.some((p) => !p)
  const firstText = m.blocks.findIndex((b) => b.type === 'text' && b.text)
  const anchor = paths.length ? (firstText >= 0 ? firstText : m.blocks.findIndex((b) => b.type === 'image-ref')) : -1
  return { paths, anchor, limited }
}

function userRow(m: HistoryMessage, b: Block, row: Row, attached: string[], clip: Clip): AgentItem {
  const said = splitReferences(b.type === 'text' ? (b.text ?? '') : '')
  const files = attached.map((p) => p.split(/[\\/]/).at(-1) || 'image')
  files.push(...said.files)
  return withImages(
    {
      ...row,
      kind: 'user',
      ...(m.from || m.asker || m.automationRun || m.shortened || said.text.length > 64000
        ? { excludeFromRecall: true as const }
        : {}),
      ...(files.length ? { files } : {}),
      text: clip(withoutCalls(said.text), 64000),
    },
    attached,
  )
}

export function projectPage(page: z.infer<typeof Page>, source: string) {
  const items: AgentItem[] = []
  const calls = new Map<string, NonNullable<AgentItem['tool']>>()
  const seen = new Set<string>()
  let limited = false
  const clip = (text: string, limit: number) => {
    if (text.length <= limit) return text
    limited = true
    return text.slice(0, limit) + '…'
  }
  const appendTool = (b: Block, row: Row) => {
    if (b.type === 'tool-call' && b.name) {
      const tool: NonNullable<AgentItem['tool']> = {
        name: b.name,
        input: clip(typeof b.input === 'string' ? b.input : (JSON.stringify(b.input) ?? ''), 4000),
        state: b.state === 'running' || b.state === 'failed' || b.state === 'interrupted' ? b.state : 'completed',
      }
      if (b.callId) calls.set(b.callId, tool)
      items.push({ ...row, kind: 'tool', tool })
    } else if (b.type === 'tool-result') {
      const tool = b.callId ? calls.get(b.callId) : items.at(-1)?.tool
      if (tool) {
        tool.output = clip(b.output ?? '', 4000)
        tool.state = b.isError ? 'failed' : 'completed'
      } else if (b.output) items.push({ ...row, kind: 'status', text: clip(b.output, 4000) })
    } else limited = true
  }
  for (const m of page.messages) {
    if (seen.has(m.id)) return null
    seen.add(m.id)
    const images = messageImages(m)
    const { anchor, paths } = images
    if (images.limited) limited = true
    for (const [i, b] of m.blocks.entries()) {
      const row = rowIdentity(m, i)
      if (i === anchor || (m.role === 'user' && b.type === 'text' && b.text)) {
        items.push(userRow(m, b, row, i === anchor ? paths : [], clip))
      } else if (b.type === 'image-ref' && m.role === 'user') continue
      else if (b.type === 'text' && b.text) {
        const kind = textKind(m.role)
        items.push({ ...row, kind, text: clip(b.text, 64000) })
      } else appendTool(b, row)
    }
  }
  if (!items.length && (page.messages.length || page.hasMore)) return null
  return {
    source,
    items,
    limited,
    ...(page.hasMore && page.beforeOffset > 0 ? { beforeOffset: page.beforeOffset } : {}),
  }
}
