import type { AgentItem } from './agent.js'

type Activity = NonNullable<AgentItem['activity']>
type Opened = NonNullable<Activity['opened']>[number]
type FileChange = {
  path: string
  added: number
  removed: number
  deleted: boolean
  partial: boolean
  patches: string[]
}
export type TurnSummary = { files: Map<string, FileChange>; opened: Map<string, Opened> }

function summarize(items: AgentItem[]): TurnSummary {
  const files = new Map<string, FileChange>()
  const opened = new Map<string, Opened>()
  const calls = new Map<string, Set<string>>()
  function collectLinks(item: AgentItem) {
    for (const pr of item.activity?.opened ?? []) {
      if (/^https?:\/\//i.test(pr.url)) opened.set(pr.url, pr)
    }
  }
  for (const item of items) {
    collectLinks(item)
    for (const edit of item.activity?.edits ?? []) {
      const { path, oldPath, owner, callId } = edit
      if (owner && calls.get(owner)?.has(path)) continue
      if (callId && edit.added + edit.removed > 0) {
        const paths = calls.get(callId) ?? new Set<string>()
        paths.add(path)
        calls.set(callId, paths)
      }
      const file = files.get(path) ??
        (oldPath ? files.get(oldPath) : undefined) ?? {
          path,
          added: 0,
          removed: 0,
          deleted: false,
          partial: false,
          patches: [],
        }
      if (oldPath && oldPath !== path) files.delete(oldPath)
      file.path = path
      file.added += edit.added
      file.removed += edit.removed
      file.partial ||= !!edit.partial
      file.deleted = !!edit.deleted
      if (item.kind === 'diff' && item.text) file.patches.push(item.text)
      files.set(path, file)
    }
  }
  return { files, opened }
}

/** 새 기기는 원래 턴의 ID를 준다. 이전 기록은 사용자 메시지로 나눈다. */
function turnsOf(items: AgentItem[]) {
  const groups = new Map<string, { last: string; items: AgentItem[] }>()
  let current = 'initial'
  for (const item of items) {
    if (item.kind === 'user') current = item.turnId ?? 'user:' + item.id
    const key = item.turnId ?? current
    if (item.kind === 'turn' || item.kind === 'status') continue
    const group = groups.get(key) ?? { last: item.id, items: [] as AgentItem[] }
    group.last = item.id
    if (item.activity || item.tool) group.items.push(item)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export function turnActivity(items: AgentItem[]) {
  const after = new Map<string, TurnSummary>()
  for (const { last, items: all } of turnsOf(items)) {
    const rows = all.filter((i) => i.activity)
    if (rows.length) after.set(last, summarize(rows))
  }
  return after
}

/** 마지막 턴에서 고친 파일(최근에 고친 것부터)과 지금 쓰는 도구. */
export function latestTurn(items: AgentItem[]) {
  const rows = turnsOf(items).at(-1)?.items ?? []
  const { files } = summarize(rows)
  const paths = rows.flatMap((i) => i.activity?.edits?.map((e) => e.path) ?? [])
  return {
    files: [...new Set(paths.reverse())].flatMap((p) => files.get(p) ?? []),
    tool: rows.findLast((i) => i.tool?.state === 'running')?.tool,
  }
}
