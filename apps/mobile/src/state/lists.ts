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

/** 컴퓨터 하나의 저장소와 워크트리. error면 읽지 못했다. */
export type HostTree = { repos: TreeRepo[]; error?: true }

/** 서버가 알려 준 지금 상태. 아직 받지 못한 목록은 없다. */
export type Lists = {
  hosts?: HostSummary[]
  teams?: TeamsSnapshot
  tickets?: Ticket[]
  workflows?: WorkflowsSnapshot
  sessions: Record<string, AgentSummary[]>
  /** 컴퓨터마다 시작할 수 있는 에이전트. */
  available: Record<string, string[]>
  trees: Record<string, HostTree>
  /** 에이전트가 만든 브라우저 공간. available이 false면 이 컴퓨터의 Pitter가 브라우저를 띄울 수 없다. */
  browser?: { available: boolean; spaces: BrowserSpaceView[] }
}

export const EMPTY: Lists = { sessions: {}, available: {}, trees: {} }

/** 아는 종류의 메시지인데 모양이 다르다. 받은 값은 담지 않는다. */
export class BadMessage extends Error {
  constructor(readonly type: string) {
    super(`모양이 다른 메시지: ${type}`)
  }
}

const pick = <T>(all: Record<string, T>, keep: Set<string>): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([id]) => keep.has(id)))

/** 서버 메시지 하나를 반영한다. 목록이 아닌 메시지는 그대로 넘긴다. */
export function applyMessage(l: Lists, m: ServerMessage): Lists {
  const need = (ok: boolean) => {
    if (!ok) throw new BadMessage(m.type)
  }
  switch (m.type) {
    case 'hosts.changed': {
      need(Array.isArray(m.hosts))
      // 끊긴 컴퓨터의 세션은 지금 상태를 모르므로 지운다. 저장소 목록은 컴퓨터가 남아 있으면 둔다.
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
  // 읽지 못하면 마지막 목록을 남기고 오류만 표시한다.
  const tree: HostTree = repos ? { repos } : { repos: l.trees[hostId]?.repos ?? [], error: true }
  return { ...l, trees: { ...l.trees, [hostId]: tree } }
}
