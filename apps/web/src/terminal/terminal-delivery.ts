import { isInlineImage, type AgentItem } from '@pitter/protocol'
import type { ChatIdentity } from '../api/store.js'
import { sameTerminal } from './terminal-history.js'

// 브라우저의 파일 객체와 임시 ID는 이 칸에서만 유효하다.
export type PendingRow = AgentItem & { localImages: File[] }
type Entry = {
  row: PendingRow
  after: { id: string; observedAt: number | undefined } | undefined
  claimed: readonly string[]
}

const normalize = (value: string | undefined) => value?.trim().replace(/\s+/g, ' ') ?? ''

export class TerminalDelivery {
  private identity?: ChatIdentity
  private sequence = 0
  private confirmed = new Set<string>()
  private entries: Entry[] = []

  read(target: ChatIdentity | null) {
    return sameTerminal(target, this.identity) ? this.entries : undefined
  }

  add(target: ChatIdentity, after: AgentItem | undefined, text: string, files: File[], sentAt: number) {
    const { sessionId, incarnation, agent } = target
    const previous = this.read(target) ?? []
    this.confirmed.clear()
    this.identity = { sessionId, incarnation, agent }
    const localImages = files.filter((file) => isInlineImage(file.name))
    const names = [...localImages, ...files.filter((file) => !isInlineImage(file.name))].map((file) => file.name)
    const row: PendingRow = {
      kind: 'user',
      id: 'pending:' + ++this.sequence,
      revision: 0,
      observedAt: sentAt,
      text,
      files: names,
      images: localImages.length,
      localImages,
    }
    this.entries = [
      ...previous.slice(-7),
      { row, after: after && { id: after.id, observedAt: after.observedAt }, claimed: [] },
    ]
    return row.id
  }

  cancel(id: string) {
    this.entries = this.entries.filter((entry) => entry.row.id !== id)
  }

  clear(target: ChatIdentity) {
    if (sameTerminal(this.identity, target)) this.entries = []
  }

  sawSubmission(id: string) {
    return this.confirmed.has(id)
  }
  settle(previous: Entry[] | undefined, next: Entry[] | undefined, confirmed: readonly string[]) {
    if (this.entries !== previous || !next) return
    this.entries = next
    for (const id of confirmed) this.confirmed.add(id)
  }
}

// 전송 확인에는 말풍선 중복 제거보다 엄격한 기준을 쓴다. 첨부 개수나 합쳐진 글만으로 초안을 지우지 않는다.
function confirmsSubmission(entry: Entry, row: AgentItem, start: number, rows: AgentItem[]) {
  return (
    (!entry.after || (start > 0 && rows[start - 1]?.id === entry.after.id)) &&
    entry.row.text?.trim().replaceAll('\r\n', '\n') === row.text?.trim().replaceAll('\r\n', '\n') &&
    (entry.row.files?.length ?? 0) === (row.files?.length ?? 0)
  )
}

// 터미널에서 Enter가 누락되면 연속 입력이 한 행에 붙어 돌아오기도 한다.
function matchJoined(
  key: string,
  keys: string[],
  eligible: (i: number) => boolean,
  matches: Map<number, number>,
  index: number,
) {
  for (let i = 0; i + 1 < keys.length; i++) {
    if (!eligible(i) || !keys[i]) continue
    let joined = keys[i]!
    for (let j = i + 1; j < keys.length && eligible(j) && keys[j]; j++) {
      joined += keys[j]
      if (joined.length > key.length) break
      if (joined === key) {
        for (let k = i; k <= j; k++) matches.set(k, index)
        break
      }
    }
    if (matches.has(i)) break
  }
}

// 기기 시계는 서로 다를 수 있다. 전송 전에 보이던 마지막 행 이후에서만 같은 글을 찾는다.
// 답변이 오기 전에 기록이 잠시 비면 임시 행을 다시 표시한다.
export function deliveryRows(entries: Entry[] | undefined, rows: AgentItem[]) {
  const confirmed: string[] = []
  if (!entries?.length) return { visible: [], keep: entries, confirmed }
  const claimed = new Set(entries.flatMap((entry) => entry.claimed))
  const retired: string[] = []
  const visible: PendingRow[] = []
  const keep: Entry[] = []
  const lastAnswer = rows.findLastIndex(
    (row) => row.kind === 'assistant' || row.kind === 'tool' || row.kind === 'reasoning',
  )
  const starts = entries.map(({ after }) => {
    if (!after) return 0
    const pos = rows.findLastIndex((row) => row.id === after.id)
    if (pos >= 0) return pos + 1
    const time = after.observedAt
    if (time === undefined) return 0
    const start = rows.findIndex((row) => row.observedAt !== undefined && row.observedAt >= time)
    return start < 0 ? rows.length : start
  })
  const keys = entries.map((entry) => normalize(entry.row.text))
  const matches = new Map<number, number>()
  for (let index = Math.min(...starts); index < rows.length && matches.size < entries.length; index++) {
    const row = rows[index]!
    if (row.kind !== 'user' || row.excludeFromRecall || claimed.has(row.id)) continue
    const key = normalize(row.text)
    const eligible = (i: number) => starts[i]! <= index && !matches.has(i)
    const exact = entries.findIndex(
      ({ row: sent }, i) =>
        eligible(i) && keys[i] === key && (!!key || (!!sent.files?.length && sent.files.length === row.files?.length)),
    )
    if (exact >= 0) {
      const entry = entries[exact]!
      if (key && confirmsSubmission(entry, row, starts[exact]!, rows)) confirmed.push(entry.row.id)
      matches.set(exact, index)
      continue
    }
    if (key) matchJoined(key, keys, eligible, matches, index)
  }
  for (const [i, entry] of entries.entries()) {
    const match = matches.get(i)
    if (match === undefined) visible.push(entry.row)
    if (match !== undefined && match < lastAnswer) retired.push(rows[match]!.id)
    else keep.push(entry)
  }
  if (!retired.length) return { visible, keep: entries, confirmed }
  // 앞선 전송을 정리해도 뒤에 보낸 같은 글이 그 행을 다시 차지할 수 없다.
  return {
    visible,
    confirmed,
    keep: keep.map((entry) => ({ ...entry, claimed: [...entry.claimed, ...retired].slice(-8) })),
  }
}
