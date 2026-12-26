export type MoveGroup = 'chats' | 'tabs' | 'spaces' | 'servers' | 'tickets' | 'actions'
export type MoveItem = {
  id: string
  group: MoveGroup
  title: string
  /** Text shown faintly on the right and searched along with the rest. */
  detail: string
  keywords?: string
  run(): void
}

/** The number shown per kind without a query, and the total when searching. */
const FIRST = 5
const MOST = 50

/** Keeps only those containing every word. Order: start of the title, start of a word, then the rest; ties keep the original order. */
export function findMoves(items: MoveItem[], query: string): MoveItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) {
    const seen: Partial<Record<MoveGroup, number>> = {}
    return items.filter((x) => (seen[x.group] = (seen[x.group] ?? 0) + 1) <= (x.group === 'actions' ? MOST : FIRST))
  }
  const rank = (x: MoveItem): number | undefined => {
    const title = x.title.toLowerCase()
    const all = `${title} ${x.detail} ${x.keywords ?? ''}`.toLowerCase()
    if (!words.every((w) => all.includes(w))) return undefined
    const at = title.indexOf(words[0]!)
    if (at === 0) return 0
    if (at > 0) return /[\s/·_.-]/.test(title[at - 1]!) ? 1 : 2
    return 3
  }
  return items
    .flatMap((x) => {
      const r = rank(x)
      return r === undefined ? [] : [{ x, r }]
    })
    .sort((a, b) => a.r - b.r)
    .slice(0, MOST)
    .map(({ x }) => x)
}
