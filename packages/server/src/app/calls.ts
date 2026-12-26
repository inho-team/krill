import { appendCalls, calledTargets, type Member, type TeamsSnapshot } from '@pitter/protocol'

type Place = { hostId: string; worktreeId: string }
type Context = {
  people: Pick<TeamsSnapshot, 'teams' | 'members'>
  /** The chat that is speaking now. */
  self?: { hostId: string; sessionId: string }
  /** Where to open a new chat when the team has no default space. */
  place?: Place | undefined
  /** Whether the tied session is still open. */
  open(hostId: string, sessionId: string): boolean
}

/** Adds to the end of the text how to talk to the teams and members the user called with @. With no one called, the text is unchanged. */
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
