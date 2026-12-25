// `text.md` 안의 쪽과 행 표시. 읽는 쪽이 넣고, 색인이 이것으로 쪽과 행을 되찾는다.
// 마크다운으로 보일 때는 드러나지 않는다.

export type MarkKind = 'page' | 'row'
const WORD = { page: '쪽', row: '행' } as const

export const mark = (kind: MarkKind, n: number) => `<!-- ${WORD[kind]} ${n} -->\n`

/** 자료에 적힌 글이 표시로 읽히지 않게 한다. */
export const plainOfMarks = (text: string) => text.replaceAll('<!--', '< !--')

export type Section = { start: number; end: number; n?: number }

/** 표시마다 나눈다. start와 end에는 표시가 들지 않는다. 표시가 없으면 전체가 하나다. */
export function sections(text: string, kind: MarkKind | undefined): Section[] {
  if (!kind) return [{ start: 0, end: text.length }]
  const found = [...text.matchAll(new RegExp(`<!-- ${WORD[kind]} (\\d+) -->\\n`, 'g'))]
  return found.map((m, i) => ({
    start: m.index + m[0].length,
    end: found[i + 1]?.index ?? text.length,
    n: Number(m[1]),
  }))
}

/** 글에서 마지막으로 나온 표시의 번호. */
export function lastMark(text: string, kind: MarkKind): number | undefined {
  const n = [...text.matchAll(new RegExp(`<!-- ${WORD[kind]} (\\d+) -->`, 'g'))].at(-1)?.[1]
  return n === undefined ? undefined : Number(n)
}
