import type { AgentModel, Member, PermissionMode } from '@pitter/protocol'
import type { Lists } from './lists'
import { modelNow } from './talk'
import { findSession, spacesView, type SessionRef, type SpaceRef } from './views'

/** Who gets the task. */
export type Who = { kind: 'member'; id: string } | { kind: 'agent'; agent: string } | { kind: 'assistant' }

export type Plan =
  /** Continues in a chat that is already open. */
  | { kind: 'continue'; session: SessionRef; member: Member }
  | { kind: 'create'; hostId: string; worktreeId: string; agent: string; model?: string; memberId?: string }
  | { kind: 'assistant'; hostId: string }
  | { kind: 'missing'; what: 'text' | 'who' | 'where' }
  | { kind: 'noAgent'; agent: string }

/** If there is no assistant and this computer is connected, a new one can be started. */
export const assistantHost = (l: Lists): string | undefined =>
  l.teams?.assistant ? undefined : l.hosts?.find((h) => h.isLocal && h.state === 'connected')?.id

/** Agents that can start a new chat. If a computer is chosen, only that computer's. */
export function agentsAt(l: Lists, hostId?: string): string[] {
  const lists = hostId === undefined ? Object.values(l.available) : [l.available[hostId] ?? []]
  return [...new Set(lists.flat())].sort()
}

/** Worktrees on connected computers. */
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

/** What can be done with what is written now. */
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

/** Chats tied to a Bot that are still open. One running in a terminal cannot be continued from the app. */
export function openChat(l: Lists, member: Member | undefined): SessionRef | undefined {
  const s = member?.session && findSession(l, member.session)
  return s && s.terminalId === undefined ? { hostId: s.hostId, sessionId: s.sessionId } : undefined
}

/** The choices for a new chat. */
export type StartOptions = { models: AgentModel[]; permissionModes: PermissionMode[] }
/** What was chosen for a new chat. Anything not chosen follows the computer's defaults. */
export type StartPicks = { model?: string; effort?: string; permissionMode?: PermissionMode }

/**
 * The values to send with a new chat. Anything not in the current list is not sent.
 * The model set on a Bot is used when none is chosen, and is sent even if the list could not be read.
 */
export function startSettings(o: StartOptions | undefined, picks: StartPicks, memberModel?: string): StartPicks {
  if (!o) return memberModel ? { model: memberModel } : {}
  const model = o.models.find((m) => m.id === picks.model)?.id ?? memberModel
  const efforts = modelNow(o.models, model)?.efforts ?? []
  const effort = efforts.find((e) => e.value === picks.effort)?.value
  const permissionMode = o.permissionModes.find((m) => m === picks.permissionMode)
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(permissionMode ? { permissionMode } : {}) }
}
