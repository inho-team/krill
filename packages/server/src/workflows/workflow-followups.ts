import { FOLLOWUP_LIMIT, type Member, type TeamsSnapshot, type Workflow } from '@pitter/protocol'

type Request = { from: string; to: string; memberId: string; question: string }

// Follow-up conversation is allowed only with the assignees of steps that ran and the teams taking part.
export class Followups {
  private members = new Set<string>()
  private teams = new Set<string>()
  private seen = new Set<string>()
  private pending: Request[] = []
  count = 0
  stopped?: 'limit' | 'duplicate' | 'unavailable'
  constructor(wf: Workflow) {
    if (wf.scope === 'team') this.teams.add(wf.ownerId)
    else this.members.add(wf.ownerId)
  }
  join(member: Member, who: string) {
    this.members.add(member.id)
    if (who.startsWith('team:')) this.teams.add(who.slice(5))
  }
  private contacts(snapshot: TeamsSnapshot) {
    const ids = new Set(this.members)
    const names = new Map<string, string | null>()
    const add = (name: string, id: string) => {
      if (!name || /^(팀|전체|all|team|here|channel)$/i.test(name)) return
      names.set(name, names.has(name) && names.get(name) !== id ? null : id)
    }
    for (const team of snapshot.teams) {
      if (!this.teams.has(team.id)) continue
      for (const id of team.memberIds) ids.add(id)
      if (team.leadId && team.memberIds.includes(team.leadId)) add(team.name, team.leadId)
    }
    for (const m of snapshot.members) if (ids.has(m.id)) add(m.name, m.id)
    return names
  }
  instruction(snapshot: TeamsSnapshot, m: Member) {
    const names = [...this.contacts(snapshot)].filter(([, id]) => id && id !== m.id).map(([name]) => '@' + name)
    if (!names.length || this.count >= FOLLOWUP_LIMIT) return ''
    return (
      'You can collaborate with ' +
      names.join(', ') +
      ". Only when unresolved work really needs a further answer, write one line per request, starting a new line with @target and then the request. These requests are passed on automatically. If it is resolved or needs the user's judgment, end with your conclusion and no mention. Do not repeat requests from quotes or examples."
    )
  }
  collect(snapshot: TeamsSnapshot, m: Member, answer: string) {
    const contacts = this.contacts(snapshot)
    const names = [...contacts.keys()].sort((a, b) => b.length - a.length)
    let fence = ''
    for (const line of answer.split(/\r?\n/)) {
      const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1]
      if (marker) {
        if (!fence) fence = marker
        else if (marker.startsWith(fence)) fence = ''
        continue
      }
      if (fence || !line.startsWith('@')) continue
      const name = names.find((n) => line.startsWith('@' + n + ' ') || line.startsWith('@' + n + '\t'))
      if (!name) continue
      const memberId = contacts.get(name)
      const question = line.slice(name.length + 1).trim()
      if (!memberId || memberId === m.id || !question || question.startsWith('@')) continue
      const key = JSON.stringify([
        memberId,
        question
          .normalize('NFKC')
          .toLowerCase()
          .replace(/[\s\p{P}]+/gu, ''),
      ])
      if (this.seen.has(key)) {
        this.stopped = 'duplicate'
        continue
      }
      if (this.count + this.pending.length >= FOLLOWUP_LIMIT) {
        this.stopped = 'limit'
        continue
      }
      this.seen.add(key)
      this.pending.push({ from: m.name, to: name, memberId, question })
    }
  }
  take(snapshot: TeamsSnapshot) {
    const contacts = this.contacts(snapshot)
    while (this.pending.length) {
      const r = this.pending.shift()!
      if (contacts.get(r.to) !== r.memberId || !snapshot.members.some((m) => m.id === r.memberId)) {
        this.stopped = 'unavailable'
        continue
      }
      this.count++
      return r
    }
  }
}
