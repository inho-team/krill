import type { HostSession } from './host-client.js'

/** Finds which shell of the current host a saved session is. meta is checked additionally only on hosts that give it. */
export function matchSession(
  saved: { id: string; hostPid: number; ptyId: number; pid: number },
  sessions: HostSession[],
  hostPid: number,
): HostSession | undefined {
  if (saved.hostPid !== hostPid) return undefined
  return sessions.find(
    (s) =>
      s.ptyId === saved.ptyId &&
      s.pid === saved.pid &&
      (s.meta === undefined || (JSON.parse(s.meta) as { sessionId?: string }).sessionId === saved.id),
  )
}
