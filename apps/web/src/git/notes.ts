import type { NoteInput, ReviewNote } from '@pitter/protocol'
import type { WorktreeRef } from '../api/store.js'
import type { Translate } from '../i18n/index.js'

export type NoteSide = ReviewNote['side']
/** 메모를 달 줄. */
export type NoteSpot = Pick<NoteInput, 'side' | 'startLine' | 'endLine' | 'excerpt'>

export const notesOf = (notes: ReviewNote[], w: WorktreeRef) =>
  notes.filter((n) => n.hostId === w.hostId && n.worktreeId === w.worktreeId)

/** 그 쪽 파일의 start~end줄. 파일이 그보다 짧으면 있는 데까지다. */
export const linesAt = (text: string, start: number, end: number) =>
  text
    .split('\n')
    .slice(start - 1, end)
    .join('\n')

export const lineLabel = (t: Translate, n: Pick<NoteInput, 'side' | 'startLine' | 'endLine'>) => {
  const lines = n.startLine === n.endLine ? `${n.startLine}` : `${n.startLine}–${n.endLine}`
  return t(n.side === 'old' ? 'note.oldLines' : 'note.lines', { lines })
}

/** 안에 든 글이 닫지 못하는 코드 울타리. */
export function fenced(code: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((s) => s.length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}\n${code}\n${fence}`
}

/** 메모를 에이전트에게 보낼 글로 묶는다. */
export function noteMessage(t: Translate, notes: ReviewNote[]): string {
  const items = [...notes]
    .sort((a, b) => a.path.localeCompare(b.path) || a.startLine - b.startLine)
    .map((n, i) => `${i + 1}. ${n.path} ${lineLabel(t, n)}\n${fenced(n.excerpt)}\n${n.text}`)
  return [t('note.intro', { n: notes.length }), ...items].join('\n\n')
}
