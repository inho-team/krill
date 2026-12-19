import type { HostSession } from './host-client.js'

/** 저장해 둔 세션이 지금 호스트의 어느 셸인지 찾는다. meta는 주는 호스트에서만 더 확인한다. */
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
