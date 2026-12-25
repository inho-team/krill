import { randomUUID } from 'node:crypto'
import type { TerminalConversation } from '@pitter/protocol'
import * as z from 'zod'
import { UnexpectedOrcaResponse } from './expect-shape.js'
import { orca, type RemoteRuntimeTransportSubscription } from './orca-runtime.js'
import { ensureClientHome, type OrcaConnection } from './rpc.js'
import { Page, projectPage, sourceFor, type Pane, type Target } from './terminal-history.js'

export type LiveSink = {
  page(conversation: TerminalConversation, replace: boolean): void
  end(error?: unknown): void
}
const Frame = z.discriminatedUnion('type', [
  Page.extend({
    type: z.literal('snapshot'),
    beforeOffset: z.int().nonnegative().optional(),
    pending: z.boolean().optional(),
    error: z.string().optional(),
  }),
  Page.extend({ type: z.literal('replacement') }),
  z.object({ type: z.literal('appended'), messages: Page.shape.messages }),
  z.object({ type: z.literal('end') }),
])
type WindowPage = z.infer<typeof Page>

// 같은 행이 갱신되면 처음 보인 순서를 유지한다. 원본 레코드를 나눈 행들은 함께 남겨야 이전 페이지와 이어진다.
function append(page: WindowPage, rows: WindowPage['messages']): WindowPage | null {
  const byId = new Map(page.messages.map((row) => [row.id, row]))
  const priority = { transcript: 3, hook: 2, scrape: 1 }
  for (const row of rows) {
    const old = byId.get(row.id)
    if (!old || priority[row.source ?? 'transcript'] >= priority[old.source ?? 'transcript']) byId.set(row.id, row)
  }
  const messages = [...byId.values()]
  if (messages.length <= 200) return { ...page, messages }
  let start = messages.length - 200
  const offset = (i: number) => messages[i]?.transcriptOffset ?? messages[i]?.transcriptOrder
  const beforeOffset = offset(start)
  if (beforeOffset === undefined || !Number.isSafeInteger(beforeOffset) || beforeOffset <= 0) return null
  while (start > 0 && offset(start - 1) === beforeOffset) start--
  return start === 0 ? { ...page, messages } : { messages: messages.slice(start), hasMore: true, beforeOffset }
}

export function watchTerminalPage(
  conn: OrcaConnection,
  pane: Pane,
  target: Target & Pick<TerminalConversation, 'status'>,
  expected: string,
  sink: LiveSink,
) {
  const controller = new AbortController()
  let sub: RemoteRuntimeTransportSubscription | undefined
  let page: WindowPage | undefined
  let replace = false
  let ended = false
  let checking = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = () => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    if (sub) sub.close()
    controller.abort()
  }
  const end = (error?: unknown) => {
    if (ended) return
    close()
    sink.end(error)
  }
  // 연달아 도착한 토큰은 한 번에 보낸다. 대상 확인 중 새 기록이 오면 확인이 끝난 시점의 창을 쓴다.
  const publish = async () => {
    if (ended || checking) return
    checking = true
    try {
      const source = await sourceFor(conn, pane, target, controller.signal)
      if (ended) return
      if (!source || source.source !== expected || !page) return end()
      const result = projectPage(page, expected)
      if (!result) return end()
      sink.page({ ...target, ...result, ...source.options, status: source.status ?? target.status }, replace)
      replace = false
    } catch (error) {
      end(error)
    } finally {
      checking = false
    }
  }
  const open = async () => {
    ensureClientHome()
    const source = await sourceFor(conn, pane, target, controller.signal)
    if (ended) return
    if (!source || source.source !== expected) return end()
    const handle = await orca.subscribeRemoteRuntimeTransport(
      conn,
      'nativeChat.subscribe',
      {
        agent: target.agent,
        sessionId: source.sessionId,
        transcriptPath: source.transcriptPath,
        limit: 200,
        subscriptionId: randomUUID(),
        capabilities: { transcriptSourceOrder: 1, transcriptPending: 1 },
      },
      15000,
      {
        onClose: end,
        onError: end,
        onBinary: end,
        onResponse(response) {
          if (ended) return
          if (!response.ok) return end(response.error)
          const parsed = Frame.safeParse(response.result)
          if (!parsed.success)
            return end(new UnexpectedOrcaResponse('nativeChat.subscribe', response.result, parsed.error.issues))
          const frame = parsed.data
          if (frame.type === 'end') return end()
          if (frame.type === 'snapshot' && frame.error) return end()
          if (frame.type === 'snapshot' && frame.pending) return
          if (frame.type === 'appended') {
            const next = page && append(page, frame.messages)
            if (!next) return end()
            page = next
          } else {
            if (frame.hasMore && !frame.beforeOffset) return end()
            page = { messages: frame.messages, hasMore: frame.hasMore, beforeOffset: frame.beforeOffset ?? 0 }
            replace ||= frame.type === 'replacement'
          }
          if (!timer && !checking)
            timer = setTimeout(() => {
              timer = undefined
              void publish()
            }, 60)
        },
      },
      { signal: controller.signal },
    )
    if (ended) handle.close()
    else sub = handle
  }
  void open().catch(end)
  return { close }
}
