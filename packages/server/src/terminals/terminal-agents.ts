import type { Session } from '@pitter/daemon/protocol'
import type { AgentStatus, AgentSummary } from '@pitter/protocol'
import { TERMINAL_PREFIX } from '../hosts/daemon-links.js'

/** 오류로 멈춘 것도 사용자가 봐야 한다. */
const STATUS: Record<NonNullable<Session['agent']>['state'], AgentStatus> = {
  working: 'working',
  blocked: 'attention',
  error: 'attention',
  done: 'idle',
  idle: 'idle',
}
/** 에이전트가 자기를 부르는 이름이 krill의 이름과 다른 것. */
const NAMES = new Map([['claude-code', 'claude']])
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)

/** 데몬 터미널에서 도는 에이전트를 채팅 세션과 같은 모양으로 바꾼다. */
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
