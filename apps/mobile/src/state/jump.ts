import { exceptAssistant, type Room } from '@pitter/protocol'
import type { Lists } from './lists'
import { spacesView, ticketsView, whoIs } from './views'

export type JumpGroup = 'rooms' | 'chats' | 'bots' | 'spaces' | 'terminals' | 'servers' | 'tickets' | 'actions'
/** 골랐을 때 열 곳. 화면을 여는 일은 화면 쪽이 한다. */
export type JumpTo =
  | { kind: 'room'; id: string }
  | { kind: 'session'; hostId: string; sessionId: string }
  | { kind: 'bot'; memberId: string }
  | { kind: 'worktree'; hostId: string; worktreeId: string }
  | { kind: 'terminal'; hostId: string; terminalId: string }
  | { kind: 'server'; id: string }
  | { kind: 'ticket'; id: string }
  | { kind: 'action'; id: string }
export type JumpItem = {
  id: string
  group: JumpGroup
  title: string
  /** 옅게 보이고 함께 찾는 글. */
  detail: string
  /** 보이지 않지만 함께 찾는 글. */
  keywords?: string
  to: JumpTo
}

/** 묻지 않았을 때 종류마다 보이는 수와, 찾았을 때 모두 합친 수. */
const FIRST = 5
const MOST = 50

const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ')

/**
 * 앱이 이미 받아 둔 목록에서 갈 곳을 모은다. 새로 묻지 않는다.
 * 대화는 최근에 움직인 것이 앞이다. Bot은 DM을 열고(dms), DM을 모르는 컴퓨터에서는 세션이 없는 Bot만 보여 맡기기를 연다.
 */
export function jumpItems(l: Lists, assistant: string, dms = false): JumpItem[] {
  const hostName = (id: string) => l.hosts?.find((h) => h.id === id)?.name
  const chats: JumpItem[] = Object.values(l.sessions)
    .flat()
    .filter((s) => !s.hidden)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => {
      const who = whoIs(l, s)
      const title = who.assistant ? assistant : who.name
      return {
        id: `chat/${s.hostId}/${s.sessionId}`,
        group: 'chats',
        title,
        detail: join(who.host, who.branch),
        keywords: [s.title, s.agent, s.lastMessage].filter(Boolean).join(' '),
        to: { kind: 'session', hostId: s.hostId, sessionId: s.sessionId },
      }
    })
  const bots: JumpItem[] = exceptAssistant(l.teams?.members ?? [])
    // 메인 대화가 목록에 있으면 그 줄이 Bot을 대신한다. 맡은 일만 있으면 Bot도 보인다.
    .filter(
      (m) => dms || !m.session || !chats.some((c) => c.id === `chat/${m.session!.hostId}/${m.session!.sessionId}`),
    )
    .map((m) => ({
      id: `bot/${m.id}`,
      group: 'bots',
      title: m.name,
      detail: m.role ?? '',
      to: { kind: 'bot', memberId: m.id },
    }))
  const spaces: JumpItem[] = []
  const terminals: JumpItem[] = []
  for (const { host, repos } of spacesView(l))
    for (const r of repos)
      for (const w of r.worktrees) {
        spaces.push({
          id: `space/${host.id}/${w.id}`,
          group: 'spaces',
          title: w.name,
          detail: join(r.name, hostName(host.id)),
          keywords: w.branch,
          to: { kind: 'worktree', hostId: host.id, worktreeId: w.id },
        })
        for (const x of w.terminals)
          terminals.push({
            id: `terminal/${host.id}/${x.id}`,
            group: 'terminals',
            title: x.title,
            detail: join(w.name, hostName(host.id)),
            to: { kind: 'terminal', hostId: host.id, terminalId: x.id },
          })
      }
  const tickets: JumpItem[] = ticketsView(l).flatMap((s) =>
    s.rows.map((row) => ({
      id: `ticket/${row.id}`,
      group: 'tickets' as const,
      title: row.title,
      detail: join(row.key, row.assignee),
      to: { kind: 'ticket' as const, id: row.id },
    })),
  )
  return [...chats, ...bots, ...spaces, ...terminals, ...tickets]
}

export const roomJumps = (rooms: Room[]): JumpItem[] =>
  rooms.map((r) => ({
    id: `room/${r.id}`,
    group: 'rooms',
    title: r.name,
    detail: '',
    keywords: `#${r.name}`,
    to: { kind: 'room', id: r.id },
  }))

/** 모든 낱말이 든 것만 남긴다. 제목의 앞, 낱말의 앞, 그 밖의 순서이고 같으면 원래 순서다(컴퓨터의 빠른 이동과 같다). */
export function findJumps(items: JumpItem[], query: string): JumpItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) {
    const seen: Partial<Record<JumpGroup, number>> = {}
    return items.filter((x) => (seen[x.group] = (seen[x.group] ?? 0) + 1) <= (x.group === 'actions' ? MOST : FIRST))
  }
  const rank = (x: JumpItem): number | undefined => {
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
