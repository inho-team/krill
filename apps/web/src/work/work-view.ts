import {
  isVideoJobOver,
  memberOf,
  type AgentSummary,
  type BrowserActivity,
  type BrowserSpaceView,
  type Member,
  type VideoJob,
  type WorkCard,
  type WorkFile,
  type WorkState,
} from '@pitter/protocol'
import type { PitterState } from '../api/store.js'

/** For this long after the last action it still counts as browser work, so the card does not change in short gaps between scripts. */
const BROWSING_MS = 30_000

export type WorkBody =
  | { kind: 'ask'; text?: string }
  | { kind: 'browser-ask'; space: string }
  | { kind: 'video'; job: VideoJob }
  | { kind: 'browser'; last: BrowserActivity | undefined }
  | { kind: 'files'; files: WorkFile[]; more: number }
  | { kind: 'text'; text?: string }
export type WorkTarget =
  | { kind: 'chat' | 'terminal'; hostId: string; sessionId: string }
  | { kind: 'space'; spaceId: string }
  | { kind: 'video'; jobId: string }
export type WorkView = {
  key: string
  state: WorkState
  /** The bot's name or the chat title. Absent for a video not tied to a session. */
  name?: string
  /** The assigned task. Absent if the same as the name. */
  task?: string
  member?: Member
  agent?: string
  startedAt?: number
  endedAt?: number
  body: WorkBody
  /** The current action shown below. */
  now?: string
  failed: boolean
  target: WorkTarget
}

type Source = Pick<PitterState, 'agents' | 'members' | 'trees' | 'browserSpaces' | 'videoJobs' | 'disconnected'> & {
  /** The bot of a session started from a channel or DM ([device, session] → bot id). */
  owners?: Map<string, string>
}
type Ref = { hostId: string; sessionId: string }
const same = (a: Ref | undefined, b: Ref) => a?.hostId === b.hostId && a.sessionId === b.sessionId

/** Files in the worktree use the path inside it; long paths outside are shortened to the last two parts. */
export function shortPath(path: string, root: string | undefined): string {
  const p = path.replaceAll('\\', '/')
  const r = root?.replaceAll('\\', '/').replace(/\/$/, '')
  if (r && p.startsWith(`${r}/`)) return p.slice(r.length + 1)
  return /^(\/|[A-Za-z]:\/)/.test(p) ? p.split('/').slice(-2).join('/') : p
}

type Extra = {
  job: VideoJob | undefined
  space: BrowserSpaceView | undefined
  session: AgentSummary | undefined
  root: string | undefined
  now: number
}

/** When several apply, shows only the first of these: something to answer, video, browser, edited files, message. */
function bodyOf(c: WorkCard, x: Extra): WorkBody {
  if (x.session?.terminalId) return { kind: 'text', text: x.session.lastMessage || x.session.agent }
  if (c.state === 'attention') return { kind: 'ask', ...(c.ask ? { text: c.ask } : {}) }
  if (c.state === 'working' && x.space?.state === 'waiting') return { kind: 'browser-ask', space: x.space.name }
  if (x.job) return { kind: 'video', job: x.job }
  if (c.state === 'working' && x.space?.state === 'agent')
    if (x.space.running || x.now - (x.space.last?.at ?? 0) < BROWSING_MS) return { kind: 'browser', last: x.space.last }
  if (c.files.length) {
    const files = c.files.map((f) => ({ ...f, path: shortPath(f.path, x.root) }))
    return { kind: 'files', files, more: c.fileCount - files.length }
  }
  const text = x.session?.lastMessage
  return { kind: 'text', ...(text ? { text } : {}) }
}

function targetOf(c: WorkCard, body: WorkBody, x: Extra): WorkTarget {
  if (body.kind === 'video') return { kind: 'video', jobId: body.job.id }
  if ((body.kind === 'browser' || body.kind === 'browser-ask') && x.space) return { kind: 'space', spaceId: x.space.id }
  return { kind: x.session?.terminalId ? 'terminal' : 'chat', hostId: c.hostId, sessionId: c.sessionId }
}

const rootOf = (s: Source, session: AgentSummary | undefined) =>
  session && s.trees[session.hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === session.worktreeId)?.rootPath

function titlesOf(s: Source, c: WorkCard, session: AgentSummary | undefined) {
  const owner = s.owners?.get(JSON.stringify([c.hostId, c.sessionId]))
  const member = memberOf(s.members, c) ?? s.members.find((m) => m.id === owner)
  const name = member?.name ?? session?.title ?? c.task
  const task = c.task ?? (member ? session?.title : undefined)
  return {
    ...(member ? { member } : {}),
    ...(session ? { agent: session.agent } : {}),
    ...(name ? { name } : {}),
    ...(task && task !== name ? { task } : {}),
  }
}

/** The tool name and target. Absolute paths inside the worktree are shortened. */
function doing(c: WorkCard, body: WorkBody, { session, root }: Extra): string | undefined {
  if (c.tool) return `${c.tool.name} ${root ? c.tool.target.replaceAll(`${root}/`, '') : c.tool.target}`.trim()
  return body.kind === 'text' ? undefined : session?.lastMessage
}

function viewOf(s: Source, c: WorkCard, jobs: VideoJob[], now: number): WorkView {
  const session = s.agents[c.hostId]?.find((a) => a.sessionId === c.sessionId)
  const spaces = s.browserSpaces.filter((b) => same(b.session, c))
  const x: Extra = {
    session,
    now,
    root: rootOf(s, session),
    space: spaces.find((b) => b.state === 'waiting') ?? spaces.find((b) => b.running) ?? spaces.at(-1),
    job: jobs.find((j) => c.state === 'working' && same(j.session, c)),
  }
  const body = bodyOf(c, x)
  const said = doing(c, body, x)
  const state = body.kind === 'browser-ask' ? 'attention' : c.state
  return {
    key: `${c.hostId}\u0000${c.sessionId}`,
    state: s.disconnected && state !== 'done' ? 'unknown' : state,
    ...titlesOf(s, c, session),
    ...(c.startedAt ? { startedAt: c.startedAt } : {}),
    ...(c.endedAt ? { endedAt: c.endedAt } : {}),
    body,
    ...(said ? { now: said } : {}),
    failed: !!c.failed,
    target: targetOf(c, body, x),
  }
}

/** Joins the server's cards with names, videos and browsers the screen already knows. Videos with no match go separately at the end. */
export function workViews(s: Source, cards: WorkCard[], now: number): WorkView[] {
  const jobs = s.videoJobs.filter((j) => !isVideoJobOver(j.status))
  const views = cards.map((c) => viewOf(s, c, jobs, now))
  const shown = new Set(views.flatMap((v) => (v.body.kind === 'video' ? [v.body.job.id] : [])))
  const rest = jobs
    // The video of a card waiting for an answer appears on that card again once answered.
    .filter((j) => !shown.has(j.id) && !cards.some((c) => c.state === 'attention' && same(j.session, c)))
    .map((job): WorkView => ({
      key: `video:${job.id}`,
      state: s.disconnected ? 'unknown' : 'working',
      ...(job.startedAt ? { startedAt: job.startedAt } : {}),
      body: { kind: 'video', job },
      failed: false,
      target: { kind: 'video', jobId: job.id },
    }))
  return [...views, ...rest]
}
