/** The screen to open when a notification is tapped. Pairs with the server's alertData. For an unknown shape, opens the activity tab. */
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
