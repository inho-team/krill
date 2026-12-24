import type { Member } from '@pitter/protocol'
import type { Lists } from './lists'
import { findSession, spacesView, type SessionRef, type SpaceRef } from './views'

/** 누구에게 맡길지. */
export type Who = { kind: 'member'; id: string } | { kind: 'agent'; agent: string } | { kind: 'assistant' }

export type Plan =
  /** 이미 열린 대화에 이어 말한다. */
  | { kind: 'continue'; session: SessionRef; member: Member }
  | { kind: 'create'; hostId: string; worktreeId: string; agent: string; model?: string; memberId?: string }
  | { kind: 'assistant'; hostId: string }
  | { kind: 'missing'; what: 'text' | 'who' | 'where' }
  | { kind: 'noAgent'; agent: string }

/** 비서가 없고 이 컴퓨터가 연결돼 있으면 새로 시작할 수 있다. */
export const assistantHost = (l: Lists): string | undefined =>
  l.teams?.assistant ? undefined : l.hosts?.find((h) => h.isLocal && h.state === 'connected')?.id

/** 새 채팅을 시작할 수 있는 에이전트. 컴퓨터를 골랐으면 그 컴퓨터의 것만이다. */
export function agentsAt(l: Lists, hostId?: string): string[] {
  const lists = hostId === undefined ? Object.values(l.available) : [l.available[hostId] ?? []]
  return [...new Set(lists.flat())].sort()
}

/** 연결된 컴퓨터의 워크트리. */
export const places = (l: Lists): (SpaceRef & { host: string; repo: string; name: string })[] =>
  spacesView(l)
    .filter((s) => s.host.state === 'connected')
    .flatMap((s) =>
      s.repos.flatMap((r) =>
        r.worktrees.map((w) => ({
          hostId: s.host.id,
          worktreeId: w.id,
          host: s.host.name,
          repo: r.name,
          name: w.name,
        })),
      ),
    )

/** 지금 적은 것으로 무엇을 할 수 있는지. */
export function planOf(
  l: Lists,
  d: { text: string; who?: Who | undefined; where?: SpaceRef | undefined; fresh: boolean },
): Plan {
  const { who, where } = d
  const member = who?.kind === 'member' ? l.teams?.members.find((m) => m.id === who.id) : undefined
  if (!d.text.trim()) return { kind: 'missing', what: 'text' }
  if (!who || (who.kind === 'member' && !member)) return { kind: 'missing', what: 'who' }
  if (who.kind === 'assistant') {
    const hostId = assistantHost(l)
    return hostId === undefined ? { kind: 'missing', what: 'who' } : { kind: 'assistant', hostId }
  }
  const open = openChat(l, member)
  if (member && open && !d.fresh) return { kind: 'continue', session: open, member }
  if (!where || !places(l).some((p) => p.hostId === where.hostId && p.worktreeId === where.worktreeId))
    return { kind: 'missing', what: 'where' }
  const agent = member ? member.engine : who.kind === 'agent' ? who.agent : ''
  if (!agentsAt(l, where.hostId).includes(agent)) return { kind: 'noAgent', agent }
  return {
    kind: 'create',
    ...where,
    agent,
    ...(member ? { memberId: member.id } : {}),
    ...(member?.model ? { model: member.model } : {}),
  }
}

/** Bot에게 묶여 아직 열려 있는 대화. 터미널에서 도는 것은 앱에서 이어 말할 수 없다. */
export function openChat(l: Lists, member: Member | undefined): SessionRef | undefined {
  const s = member?.session && findSession(l, member.session)
  return s && s.terminalId === undefined ? { hostId: s.hostId, sessionId: s.sessionId } : undefined
}
