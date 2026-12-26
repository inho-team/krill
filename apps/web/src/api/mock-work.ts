import type { AgentSummary, ClientMessage, ServerMessage, WorkCard } from '@pitter/protocol'

const EDITS = [
  { path: 'src/Header.tsx', added: 24, removed: 6 },
  { path: 'src/Hero.tsx', added: 61, removed: 0 },
  { path: 'src/Rooms.tsx', added: 18, removed: 3 },
  { path: 'src/site.css', added: 42, removed: 9 },
]
const TICK_MS = 1500

/** A fake work site. Edits files in turn while being viewed. With workSample in the address, also shows finished work. */
export function createMockWork(emit: (m: ServerMessage) => void, sessions: AgentSummary[]) {
  const began = Date.now() - 252_000
  const files = EDITS.map((f) => ({ ...f }))
  const sample = typeof location !== 'undefined' && new URLSearchParams(location.search).has('workSample')
  let timer: ReturnType<typeof setInterval> | undefined
  let n = 0
  const card = (s: AgentSummary): WorkCard => {
    const at = { hostId: s.hostId, sessionId: s.sessionId }
    if (s.status === 'attention')
      return { ...at, state: 'attention', ask: 'pnpm test --filter upload', files: [], fileCount: 0 }
    return {
      ...at,
      state: 'working',
      startedAt: began,
      tool: { name: 'Edit', target: files[0]!.path },
      files: files.map((f) => ({ ...f })),
      fileCount: 6,
    }
  }
  const send = () => {
    const cards = sessions.filter((s) => s.status !== 'idle' && s.status !== 'unknown').map(card)
    if (sample)
      cards.push({
        hostId: 'mac',
        sessionId: 'work-done',
        state: 'done',
        endedAt: began + 60_000,
        task: 'Write the intro copy',
        files: [{ path: 'content/intro.md', added: 38, removed: 4 }],
        fileCount: 1,
      })
    emit({ v: 1, type: 'work.changed', cards })
  }
  return (m: Extract<ClientMessage, { type: 'work.watch' }>) => {
    clearInterval(timer)
    if (!m.on) return
    send()
    timer = setInterval(() => {
      const next = files.pop()!
      next.added += 1 + (n++ % 4)
      files.unshift(next)
      send()
    }, TICK_MS)
  }
}
