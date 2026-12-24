import type { AgentSummary } from '@pitter/protocol'

export type TimedAgent = AgentSummary & { promptIdleAt?: number }

// 세션 이름과 미리보기 변경은 캐시를 연장하지 않는다. 첫 목록에서는 답변을 마쳤다는 근거가 있어야 한다.
export function trackPromptIdle(previous: TimedAgent[], sessions: AgentSummary[], now: number): TimedAgent[] {
  const last = new Map(previous.map((s) => [s.sessionId, s]))
  return sessions.map((s) => {
    if (s.agent !== 'claude' || s.status !== 'idle') return s
    const prior = last.get(s.sessionId)
    const same =
      prior?.hostId === s.hostId && prior.agent === s.agent && prior.terminalId === s.terminalId ? prior : undefined
    if (same?.status === 'idle' && same.promptIdleAt !== undefined) return { ...s, promptIdleAt: same.promptIdleAt }
    const finished = same?.status === 'working'
    if (!finished && !s.done && !s.lastMessage?.trim()) return s
    // 새 전환은 이 기기에서 관측한 시각을 쓴다. 복원할 때는 유효한 밀리초 시각만 사용한다.
    const at = finished ? now : s.updatedAt
    return Number.isSafeInteger(at) && at > 1e12 && at <= now + 60000 ? { ...s, promptIdleAt: Math.min(now, at) } : s
  })
}

export function earliestPromptIdle(sessions: TimedAgent[]) {
  let earliest: number | undefined
  for (const s of sessions) {
    if (s.agent !== 'claude' || s.status !== 'idle' || s.promptIdleAt === undefined) continue
    if (earliest === undefined || s.promptIdleAt < earliest) earliest = s.promptIdleAt
  }
  return earliest
}

export function cacheCountdown(remaining: number) {
  const total = Math.ceil(Math.max(0, remaining) / 1000)
  return {
    label: Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0'),
    state: total === 0 ? 'expired' : total <= 60 ? 'warning' : 'active',
  }
}
