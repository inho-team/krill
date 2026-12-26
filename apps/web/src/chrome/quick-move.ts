export type MoveGroup = 'chats' | 'tabs' | 'spaces' | 'servers' | 'tickets' | 'actions'
export type MoveItem = {
  id: string
  group: MoveGroup
  title: string
  /** 오른쪽에 옅게 보이고 함께 찾는 글. */
  detail: string
  keywords?: string
  run(): void
}

/** 묻지 않았을 때 종류마다 보이는 수와, 찾았을 때 모두 합친 수. */
const FIRST = 5
const MOST = 50

/** 모든 낱말이 든 것만 남긴다. 제목의 앞, 낱말의 앞, 그 밖의 순서이고 같으면 원래 순서다. */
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
