import { PausedOperation, type GitChange, type GitChangeStatus, type GitDiff, type GitStatus } from '@pitter/protocol'
import { diffLines, foldDiff, type DiffLine } from '../../../web/src/git/diff'

export type ChangeGroups = {
  /** 풀지 않은 충돌. 커밋을 막는다. */
  conflicts: GitChange[]
  /** 커밋에 담은 변경. */
  staged: GitChange[]
  /** 아직 담지 않은 변경과 새 파일. */
  rest: GitChange[]
}

/** 변경을 화면의 묶음으로 나눈다. 같은 파일이 담은 쪽과 담지 않은 쪽에 함께 있을 수 있다. */
export function groupChanges(status: GitStatus): ChangeGroups {
  const byPath = (a: GitChange, b: GitChange) => a.path.localeCompare(b.path)
  const open = status.changes.filter((c) => !c.conflict)
  return {
    conflicts: status.changes.filter((c) => c.conflict).sort(byPath),
    staged: open.filter((c) => c.area === 'staged').sort(byPath),
    rest: open.filter((c) => c.area !== 'staged').sort(byPath),
  }
}

/** 지금 멈춰 있는 merge나 rebase. 없으면 undefined다. */
export const pausedOf = (status: GitStatus): PausedOperation | undefined =>
  PausedOperation.safeParse(status.operation).data

/** 커밋할 수 없는 까닭. 할 수 있으면 undefined다. */
export type CommitBlock = 'conflicts' | 'paused' | 'nothing' | 'message'
export function commitBlock(status: GitStatus, message: string): CommitBlock | undefined {
  const g = groupChanges(status)
  if (g.conflicts.length) return 'conflicts'
  if (pausedOf(status)) return 'paused'
  if (g.staged.length === 0) return 'nothing'
  return message.trim() ? undefined : 'message'
}

/** 담은 파일 가운데 담지 않은 변경도 남아 있는 것. 커밋에는 담은 부분만 들어간다. */
export const partlyStaged = (g: ChangeGroups): string[] =>
  g.staged.map((c) => c.path).filter((path) => g.rest.some((c) => c.path === path))

export type DiffRow = ({ kind: 'line' } & { line: DiffLine }) | { kind: 'fold'; count: number }
export type DiffView =
  { state: 'text'; rows: DiffRow[]; added: number; removed: number } | { state: 'binary' | 'large' }

/** 두 글을 견줘 화면의 줄로 만든다. 바뀐 곳 둘레만 남기고 접는다. */
export function textDiff(original: string, modified: string): Extract<DiffView, { state: 'text' }> {
  const lines = diffLines(original, modified)
  const rows = foldDiff(lines).flatMap((p): DiffRow[] =>
    p.folded
      ? [{ kind: 'fold', count: p.count }]
      : lines.slice(p.from, p.from + p.count).map((line) => ({ kind: 'line', line })),
  )
  return {
    state: 'text',
    rows,
    added: lines.filter((l) => l.kind === '+').length,
    removed: lines.filter((l) => l.kind === '-').length,
  }
}

/** 비교를 화면의 줄로 만든다. */
export function diffView(diff: GitDiff): DiffView {
  if (diff.kind === 'binary') return { state: diff.tooLarge ? 'large' : 'binary' }
  return textDiff(diff.original, diff.modified)
}

/** 파일 목록에 붙일 표시. 폴더는 안에 바뀐 것이 있으면 'inside'다. */
export type Mark = GitChangeStatus | 'conflict' | 'inside'

/** dir 폴더에 보이는 이름마다 바뀜 표시를 붙인다. */
export function marksIn(status: GitStatus, dir: string): Map<string, Mark> {
  const marks = new Map<string, Mark>()
  const prefix = dir ? `${dir}/` : ''
  for (const c of status.changes) {
    if (!c.path.startsWith(prefix)) continue
    const rest = c.path.slice(prefix.length)
    const cut = rest.indexOf('/')
    if (cut >= 0) marks.set(rest.slice(0, cut), 'inside')
    else if (marks.get(rest) !== 'conflict') marks.set(rest, c.conflict ? 'conflict' : c.status)
  }
  return marks
}
