import { appendCalls, calledTargets, type Member, type TeamsSnapshot } from '@pitter/protocol'

type Place = { hostId: string; worktreeId: string }
type Context = {
  people: Pick<TeamsSnapshot, 'teams' | 'members'>
  /** 지금 말하는 채팅. */
  self?: { hostId: string; sessionId: string }
  /** 팀에 기본 스페이스가 없을 때 새 채팅을 열 곳. */
  place?: Place | undefined
  /** 묶인 세션이 아직 열려 있는가. */
  open(hostId: string, sessionId: string): boolean
}

/** 사용자가 @로 부른 팀과 팀원에게 말을 걸 방법을 글 끝에 붙인다. 부른 대상이 없으면 글 그대로다. */
export function withCalls(text: string, c: Context): string {
  const targets = calledTargets(text, c.people)
  if (!targets.length) return text
  const { teams, members } = c.people
  const at = (p: Place | null | undefined) => (p ? { worktree: { host: p.hostId, id: p.worktreeId } } : {})
  const describe = (m: Member, home?: Place | null) => {
    const s = m.session
    const own = home ?? teams.find((t) => t.defaultSpace && t.memberIds.includes(m.id))?.defaultSpace
    return {
      id: m.id,
      name: m.name,
      role: m.role,
      agent: m.engine,
      ...(s && c.open(s.hostId, s.sessionId)
        ? {
            session: { host: s.hostId, id: s.sessionId },
            ...(s.hostId === c.self?.hostId && s.sessionId === c.self.sessionId ? { self: true } : {}),
          }
        : at(own ?? c.place)),
    }
  }
  return appendCalls(
    text,
    targets.map((x) => {
      if (x.kind === 'member') return { kind: 'agent', ...describe(members.find((m) => m.id === x.id)!) }
      const team = teams.find((t) => t.id === x.id)!
      const people = members.filter((m) => team.memberIds.includes(m.id))
      const lead = people.find((m) => m.id === team.leadId)
      return {
        kind: 'team',
        name: team.name,
        lead: lead ? describe(lead, team.defaultSpace) : null,
        members: people.filter((m) => m !== lead).map((m) => describe(m, team.defaultSpace)),
      }
    }),
  )
}
