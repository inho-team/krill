import type {
  AgentSummary,
  BrowserSpaceView,
  HostSummary,
  ServerMessage,
  TeamsSnapshot,
  Ticket,
  TreeRepo,
  WorkflowsSnapshot,
} from '@pitter/protocol'

/** One computer's repositories and worktrees. With error, they could not be read. */
export type HostTree = { repos: TreeRepo[]; error?: true }

/** The current state as reported by the server. Lists not received yet are absent. */
export type Lists = {
  hosts?: HostSummary[]
  teams?: TeamsSnapshot
  tickets?: Ticket[]
  workflows?: WorkflowsSnapshot
  sessions: Record<string, AgentSummary[]>
  /** The agents each computer can start. */
  available: Record<string, string[]>
  trees: Record<string, HostTree>
  /** Browser spaces made by agents. If available is false, Pitter on this computer cannot run a browser. */
  browser?: { available: boolean; spaces: BrowserSpaceView[] }
}

export const EMPTY: Lists = { sessions: {}, available: {}, trees: {} }

/** A message of a known type but with a different shape. The received value is not included. */
export class BadMessage extends Error {
  constructor(readonly type: string) {
    super(`message with an unexpected shape: ${type}`)
  }
}

const pick = <T>(all: Record<string, T>, keep: Set<string>): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([id]) => keep.has(id)))

/** Applies one server message. Messages that are not lists are passed on as is. */
export function applyMessage(l: Lists, m: ServerMessage): Lists {
  const need = (ok: boolean) => {
    if (!ok) throw new BadMessage(m.type)
  }
  switch (m.type) {
    case 'hosts.changed': {
      need(Array.isArray(m.hosts))
      // Sessions of a disconnected computer are removed because their current state is unknown. Its repository list stays while the computer is still there.
      const connected = new Set(m.hosts.filter((h) => h.state === 'connected').map((h) => h.id))
      const known = new Set(m.hosts.map((h) => h.id))
      return {
        ...l,
        hosts: m.hosts,
        sessions: pick(l.sessions, connected),
        trees: pick(l.trees, known),
        available: pick(l.available, connected),
      }
    }
    case 'agents.changed':
      need(typeof m.hostId === 'string' && Array.isArray(m.sessions))
      need(Array.isArray(m.available))
      return {
        ...l,
        sessions: { ...l.sessions, [m.hostId]: m.sessions },
        available: { ...l.available, [m.hostId]: m.available },
      }
    case 'teams.changed':
      need(Array.isArray(m.teams) && Array.isArray(m.members))
      return {
        ...l,
        teams: {
          teams: m.teams,
          members: m.members,
          ...(m.assistant ? { assistant: m.assistant } : {}),
          ...(m.assistantBot ? { assistantBot: m.assistantBot } : {}),
        },
      }
    case 'tickets.changed':
      need(Array.isArray(m.tickets))
      return { ...l, tickets: m.tickets }
    case 'workflows.changed':
      need(Array.isArray(m.workflows) && Array.isArray(m.runs))
      return { ...l, workflows: { workflows: m.workflows, runs: m.runs } }
    case 'browser.changed':
      need(Array.isArray(m.spaces))
      return { ...l, browser: { available: m.available, spaces: m.spaces } }
    default:
      return l
  }
}

export function applyTree(l: Lists, hostId: string, repos: TreeRepo[] | undefined): Lists {
  // If it cannot be read, keep the last list and only mark the error.
  const tree: HostTree = repos ? { repos } : { repos: l.trees[hostId]?.repos ?? [], error: true }
  return { ...l, trees: { ...l.trees, [hostId]: tree } }
}
