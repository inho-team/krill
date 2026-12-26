import type { AgentItem, AgentModel, PendingAsk, QueueAction, QueuedMessage } from '@pitter/protocol'

export type TalkRow = { key: string; item: AgentItem } | { key: string; run: AgentItem[] }

/** 실패나 취소처럼 사람이 알아야 할 턴의 끝. */
export const badTurn = (i: AgentItem) => /fail|cancel|interrupt|abort|error/i.test(i.label ?? '')

/** 이어진 도구와 생각을 한 줄로 묶는다. 보이지 않는 턴 경계는 묶음을 끊지 않는다. */
export function talkRows(items: AgentItem[]): TalkRow[] {
  const rows: TalkRow[] = []
  let run: AgentItem[] | undefined
  for (const item of items) {
    if (item.kind === 'turn' && !badTurn(item)) continue
    if (item.kind === 'tool' || item.kind === 'reasoning') {
      if (run) run.push(item)
      else rows.push({ key: item.id, run: (run = [item]) })
    } else {
      run = undefined
      rows.push({ key: item.id, item })
    }
  }
  return rows
}

/** 첫 화면의 줄 안에서 답해도 되는 것. 내용이 잘리거나 고를 것이 많으면 시트에서 답한다. */
export function answersInline(item: AgentItem): boolean {
  const { approval, ask } = item
  if (approval) {
    const detail = approval.detail ?? ''
    return approval.options.length <= 3 && detail.length <= 240 && detail.split('\n').length <= 5
  }
  const only = ask?.questions.length === 1 ? ask.questions[0]! : undefined
  return !!only && !only.multi && !only.free && only.options.length <= 3 && only.options.every((o) => !o.preview)
}

export const askKey = (a: PendingAsk) => `${a.hostId}/${a.sessionId}/${a.item.id}`

/** 차례로 답할 때 보일 것. 나중으로 미룬 것은 뒤로 보내고, 모두 미뤘으면 처음부터 다시 돈다. */
export function nextAsk(asks: PendingAsk[], later: string[], first?: string): PendingAsk | undefined {
  const fresh = asks.filter((a) => !later.includes(askKey(a)))
  const pinned = first === undefined ? undefined : fresh.find((a) => askKey(a) === first)
  if (pinned ?? fresh[0]) return pinned ?? fresh[0]
  return [...asks].sort((a, b) => later.lastIndexOf(askKey(a)) - later.lastIndexOf(askKey(b)))[0]
}

/** 기다리는 말을 한 칸 옮기는 요청. 순번이 아니라 옆의 말을 기준으로 삼는다. 끝이면 없다. */
export function moveAction(messages: QueuedMessage[], id: string, by: -1 | 1): QueueAction | undefined {
  const at = messages.findIndex((m) => m.id === id)
  const anchor = at < 0 ? undefined : messages[at + by]
  if (!anchor) return undefined
  return { op: 'move', messageId: id, side: by < 0 ? 'before' : 'after', anchorId: anchor.id }
}

/** 지금 모델. 고른 것이 없으면 기기의 기본 모델이다. */
export const modelNow = (models: AgentModel[], id: string | undefined): AgentModel | undefined =>
  models.find((m) => m.id === id) ?? (id === undefined ? models.find((m) => m.isDefault) : undefined)

/** One-line title of a question or approval. */
export const askTitle = (item: AgentItem): string => item.approval?.title ?? item.ask?.questions[0]?.text ?? ''
