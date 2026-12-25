import type { BrowserAsk, BrowserSpaceView, MemberStatus } from '@pitter/protocol'
import type { Lists } from './lists'
import { botsView, type SessionRef } from './views'
import { runAsks } from './workflows'

/** 답을 기다리는 브라우저 공간. */
export const spaceAsks = (l: Lists): BrowserSpaceView[] => (l.browser?.spaces ?? []).filter((s) => s.ask)

/** 활동 탭의 배지: 답할 세션, 브라우저 공간, 워크플로의 수. */
export const needsOf = (l: Lists): number => botsView(l).needs + spaceAsks(l).length + runAsks(l).length

/** 이 대화가 연 공간. */
export const spacesOf = (l: Lists, at: SessionRef): BrowserSpaceView[] =>
  (l.browser?.spaces ?? []).filter((s) => s.session?.hostId === at.hostId && s.session.sessionId === at.sessionId)

/** 답할 것, 내가 쥔 것, 일하는 것 순서로 보인다. */
const rank = (s: BrowserSpaceView) =>
  s.ask ? 0 : s.state === 'user' ? 1 : s.running ? 2 : s.state === 'interrupted' ? 4 : 3
export const sortSpaces = (all: BrowserSpaceView[]): BrowserSpaceView[] =>
  [...all].sort((a, b) => rank(a) - rank(b) || (b.last?.at ?? 0) - (a.last?.at ?? 0))

export type SpaceDoing = 'waiting' | 'mine' | 'elsewhere' | 'running' | 'idle' | 'interrupted'
/** 폰에서 본 공간의 상태. 폰은 늘 원격 화면으로 조작한다. */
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
/** 권한 이름을 우리말로 바꾼다. 모르는 것은 온 이름을 그대로 보인다. */
export const permissionNames = (
  ask: Extract<BrowserAsk, { kind: 'permission' }>,
  name: (k: KnownPermission) => string,
) => ask.what.map((w) => ((KNOWN as readonly string[]).includes(w) ? name(w as KnownPermission) : w)).join(', ')
