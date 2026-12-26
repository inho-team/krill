// Page and row marks inside `text.md`. The reader puts them in, and the index uses them to recover pages and rows.
// They are not visible when shown as Markdown.

export type MarkKind = 'page' | 'row'
const WORD = { page: '쪽', row: '행' } as const

export const mark = (kind: MarkKind, n: number) => `<!-- ${WORD[kind]} ${n} -->\n`

/** Keeps text written in a source from being read as a mark. */
export const plainOfMarks = (text: string) => text.replaceAll('<!--', '< !--')

export type Section = { start: number; end: number; n?: number }

/** Splits at each mark. start and end do not include the marks. Without marks, the whole is one section. */
export function sections(text: string, kind: MarkKind | undefined): Section[] {
  if (!kind) return [{ start: 0, end: text.length }]
  const found = [...text.matchAll(new RegExp(`<!-- ${WORD[kind]} (\\d+) -->\\n`, 'g'))]
  return found.map((m, i) => ({
    start: m.index + m[0].length,
    end: found[i + 1]?.index ?? text.length,
    n: Number(m[1]),
  }))
}

/** The number of the last mark in the text. */
export function lastMark(text: string, kind: MarkKind): number | undefined {
  const n = [...text.matchAll(new RegExp(`<!-- ${WORD[kind]} (\\d+) -->`, 'g'))].at(-1)?.[1]
  return n === undefined ? undefined : Number(n)
}
