import { PausedOperation, type GitChange, type GitChangeStatus, type GitDiff, type GitStatus } from '@pitter/protocol'
import { diffLines, foldDiff, type DiffLine } from '../../../web/src/git/diff'

export type ChangeGroups = {
  /** Unresolved conflicts. They block a commit. */
  conflicts: GitChange[]
  /** Changes staged for the commit. */
  staged: GitChange[]
  /** Changes not staged yet, and new files. */
  rest: GitChange[]
}

/** Splits changes into the groups on screen. The same file can be both staged and unstaged. */
export function groupChanges(status: GitStatus): ChangeGroups {
  const byPath = (a: GitChange, b: GitChange) => a.path.localeCompare(b.path)
  const open = status.changes.filter((c) => !c.conflict)
  return {
    conflicts: status.changes.filter((c) => c.conflict).sort(byPath),
    staged: open.filter((c) => c.area === 'staged').sort(byPath),
    rest: open.filter((c) => c.area !== 'staged').sort(byPath),
  }
}

/** The merge or rebase that is stopped now. undefined if there is none. */
export const pausedOf = (status: GitStatus): PausedOperation | undefined =>
  PausedOperation.safeParse(status.operation).data

/** Why a commit is not possible. undefined if it is. */
export type CommitBlock = 'conflicts' | 'paused' | 'nothing' | 'message'
export function commitBlock(status: GitStatus, message: string): CommitBlock | undefined {
  const g = groupChanges(status)
  if (g.conflicts.length) return 'conflicts'
  if (pausedOf(status)) return 'paused'
  if (g.staged.length === 0) return 'nothing'
  return message.trim() ? undefined : 'message'
}

/** Staged files that also have unstaged changes. Only the staged part goes into the commit. */
export const partlyStaged = (g: ChangeGroups): string[] =>
  g.staged.map((c) => c.path).filter((path) => g.rest.some((c) => c.path === path))

export type DiffRow = ({ kind: 'line' } & { line: DiffLine }) | { kind: 'fold'; count: number }
export type DiffView =
  { state: 'text'; rows: DiffRow[]; added: number; removed: number } | { state: 'binary' | 'large' }

/** Compares two texts and makes lines for the screen. Keeps only the area around changes and collapses the rest. */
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

/** Makes lines for the screen from a diff. */
export function diffView(diff: GitDiff): DiffView {
  if (diff.kind === 'binary') return { state: diff.tooLarge ? 'large' : 'binary' }
  return textDiff(diff.original, diff.modified)
}

/** The mark for a file list entry. A folder is 'inside' if something in it changed. */
export type Mark = GitChangeStatus | 'conflict' | 'inside'

/** Puts a change mark on each name shown in the folder dir. */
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
