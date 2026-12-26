import type { Session } from '@pitter/daemon/protocol'
import type { AgentStatus, AgentSummary } from '@pitter/protocol'
import { TERMINAL_PREFIX } from '../hosts/daemon-links.js'

/** The user should see ones stopped by an error too. */
const STATUS: Record<NonNullable<Session['agent']>['state'], AgentStatus> = {
  working: 'working',
  blocked: 'attention',
  error: 'attention',
  done: 'idle',
  idle: 'idle',
}
/** Agents whose own name differs from krill's name for them. */
const NAMES = new Map([['claude-code', 'claude']])
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

/** Turns agents running in daemon terminals into the same shape as chat sessions. */
export function terminalAgents(hostId: string, sessions: Session[]): AgentSummary[] {
  return sessions.flatMap(({ id, alive, worktreeId = '', title, agent }) => {
    if (!alive || !agent) return []
    const terminalId = TERMINAL_PREFIX + id
    const app = agent.app ?? 'agent'
    return {
      hostId,
      sessionId: terminalId,
      terminalId,
      worktreeId,
      agent: NAMES.get(app) ?? app,
      status: STATUS[agent.state],
      title: cut(agent.title ?? title, 120),
      ...(agent.msg ? { lastMessage: cut(agent.msg, 200) } : {}),
      ...(agent.state === 'done' ? { done: true as const } : {}),
      updatedAt: agent.at,
    }
  })
}
