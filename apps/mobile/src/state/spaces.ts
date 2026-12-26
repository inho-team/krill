import type { BrowserAsk, BrowserSpaceView, MemberStatus } from '@pitter/protocol'
import type { Lists } from './lists'
import { botsView, type SessionRef } from './views'
import { runAsks } from './workflows'

/** Browser spaces waiting for an answer. */
export const spaceAsks = (l: Lists): BrowserSpaceView[] => (l.browser?.spaces ?? []).filter((s) => s.ask)

/** The badge on the activity tab: the number of sessions, browser spaces and workflows to answer. */
export const needsOf = (l: Lists): number => botsView(l).needs + spaceAsks(l).length + runAsks(l).length

/** The spaces this chat opened. */
export const spacesOf = (l: Lists, at: SessionRef): BrowserSpaceView[] =>
  (l.browser?.spaces ?? []).filter((s) => s.session?.hostId === at.hostId && s.session.sessionId === at.sessionId)

/** Shown in this order: to answer, held by me, working. */
const rank = (s: BrowserSpaceView) =>
  s.ask ? 0 : s.state === 'user' ? 1 : s.running ? 2 : s.state === 'interrupted' ? 4 : 3
export const sortSpaces = (all: BrowserSpaceView[]): BrowserSpaceView[] =>
  [...all].sort((a, b) => rank(a) - rank(b) || (b.last?.at ?? 0) - (a.last?.at ?? 0))

export type SpaceDoing = 'waiting' | 'mine' | 'elsewhere' | 'running' | 'idle' | 'interrupted'
/** The state of a space as seen from the phone. The phone always controls through the remote screen. */
export function doing(s: BrowserSpaceView): SpaceDoing {
  if (s.state === 'interrupted') return 'interrupted'
  if (s.state === 'waiting') return 'waiting'
  if (s.state === 'user') return s.remote ? 'mine' : 'elsewhere'
  return s.running ? 'running' : 'idle'
}
export const SHAPE: Record<SpaceDoing, MemberStatus> = {
  waiting: 'need',
  mine: 'work',
  elsewhere: 'work',
  running: 'work',
  idle: 'idle',
  interrupted: 'unknown',
}

const KNOWN = ['camera', 'microphone', 'geolocation', 'clipboard-read'] as const
export type KnownPermission = (typeof KNOWN)[number]
/** Turns a permission name into plain wording. An unknown one shows under the name it came with. */
export const permissionNames = (
  ask: Extract<BrowserAsk, { kind: 'permission' }>,
  name: (k: KnownPermission) => string,
) => ask.what.map((w) => ((KNOWN as readonly string[]).includes(w) ? name(w as KnownPermission) : w)).join(', ')
