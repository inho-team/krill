import type { AgentSummary } from '@pitter/protocol'

export type TimedAgent = AgentSummary & { promptIdleAt?: number }

// Changes to the session name or preview do not extend the cache. The first list needs evidence that an answer finished.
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
    // New transitions use the time observed on this device. Restoring uses only valid millisecond times.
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
