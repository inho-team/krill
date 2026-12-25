/** 알림을 눌렀을 때 열 화면. 서버의 alertData와 짝이다. 모르는 모양이면 활동 탭을 연다. */
export function placeOfPush(data: unknown): string {
  const d = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>
  const id = (key: string) => {
    const v = d[key]
    return typeof v === 'string' && v !== '' ? encodeURIComponent(v) : undefined
  }
  const [host, session, space, run] = [id('hostId'), id('sessionId'), id('space'), id('run')]
  if (space) return `/browser/${space}`
  if (run) return `/run/${run}`
  if (host && session) return `/session/${host}/${session}`
  return d.kind === 'test' ? '/settings' : '/activity'
}
