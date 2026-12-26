import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type {
  CliComputerView,
  CliBrowserSpace,
  CliDesignChecked,
  CliHost,
  CliHostReport,
  CliSent,
  CliSessionHalt,
  CliSessionDetail,
  CliTask,
  CliTaskStarted,
  CliTerminal,
  CliTerminalRead,
  CliTicket,
  CliTool,
  CliToolSource,
  CliWorktree,
  VideoJob,
  Scene,
} from '@pitter/protocol'
import { toolCanonical } from '@pitter/protocol'
import type { Io } from '../src/run.js'

export const TOKEN = 'cli-secret-token'
export const ticket: CliTicket = {
  key: 'PIT-12',
  title: 'Fix sign-in',
  body: 'First line of the body\nSecond line',
  tag: 'GUI',
  status: 'review',
  assignee: 'Seoha',
  link: 'PR #52',
  updatedAt: 1,
}
export const hostRow: CliHost = { id: 'h1', name: 'mac', isLocal: true, state: 'connected', appVersion: '1.4.310' }
export const report: CliHostReport = { id: 'h1', name: 'mac' }
export const worktree: CliWorktree = {
  hostId: 'h1',
  host: 'mac',
  id: 'r1::/p/krill',
  repo: 'krill',
  name: 'root',
  branch: 'main',
  path: '/p/krill',
  isMain: true,
}
export const session: CliSessionDetail = {
  hostId: 'h1',
  host: 'mac',
  id: 's1',
  kind: 'chat',
  agent: 'claude',
  status: 'working',
  repo: 'krill',
  workspace: 'root',
  worktreeId: 'r1::/p/krill',
  title: 'Lookup design',
  updatedAt: 1,
  lastMessage: 'First line\nSecond line',
}

export const REQUEST = '7d0e1c2a-0000-4000-8000-000000000001'
export const asked = { hostId: 'h1', host: 'mac', requestId: REQUEST }
export const sent: CliSent = { ...asked, sessionId: 's1', delivery: 'queued' }
export const halt: CliSessionHalt = {
  hostId: 'h1',
  host: 'mac',
  sessionId: 's1',
  title: 'Lookup design',
  worktreeId: 'r1::/p/krill',
  outcome: 'stopped',
  waited: false,
  queued: 0,
  background: 0,
  ended: 0,
}

export const space: CliBrowserSpace = {
  id: 'sp_abc-1',
  name: 'Pricing research',
  state: 'agent',
  running: false,
  pages: [
    { page: 'p1', url: 'http://localhost:5173/', title: 'Pricing' },
    { page: 'p2', url: 'http://localhost:5173/pay', title: 'Payment', opener: 'p1' },
  ],
}

export const terminal: CliTerminal = {
  hostId: 'h1',
  host: 'mac',
  id: 'term_1',
  worktreeId: 'r1::/p/krill',
  repo: 'krill',
  workspace: 'root',
  title: 'dev server',
  made: true,
  agent: false,
}
export const output: CliTerminalRead = {
  hostId: 'h1',
  host: 'mac',
  id: 'term_1',
  lines: ['first line', 'second line'],
  limited: false,
  screenUnavailable: false,
}

export const taskId = `tk_${REQUEST}`
export const work: CliTask = {
  id: taskId,
  title: 'Fix sign-in',
  agent: 'codex',
  state: 'working',
  now: 'ok',
  hostId: 'h1',
  host: 'mac',
  worktreeId: 'r1::/p/fix',
  made: true,
  sessionId: `krill-${REQUEST}`,
  createdAt: 1,
  updatedAt: 1,
  news: null,
}
export const doneTask: CliTask = {
  ...work,
  state: 'done',
  news: { state: 'done', answer: 'Fixed.\nTests pass.', cut: false, held: false },
}
export const started: CliTaskStarted = { task: work, tell: 'chat', left: 0, setupSkipped: false, baseChanged: false }

export const toolFiles = {
  'tool.json': JSON.stringify({
    name: 'pr-summary',
    description: 'Drafts a PR body.',
    usage: 'pr-summary [--base branch]',
    run: ['node', 'main.mjs', '--quiet'],
  }),
  'main.mjs': 'console.log(1)\n',
  'lib/util.mjs': 'export const a = 1\n',
}
/** Writes the tool files as a folder. */
export function toolFolder(dir: string, files: Record<string, string> = toolFiles): string {
  const root = join(dir, 'tool')
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), body)
  }
  return root
}
export const toolRow: CliTool = {
  name: 'pr-summary',
  ref: 'pr-summary',
  owner: null,
  runnable: true,
  state: 'approved',
  description: 'Drafts a PR body.',
  usage: 'pr-summary [--base branch]',
  approved: 1,
  pending: null,
  reason: null,
}
export const toolSource: CliToolSource = {
  name: 'pr-summary',
  n: 1,
  hash: createHash('sha256').update(toolCanonical(toolFiles)).digest('hex'),
  run: ['node', 'main.mjs', '--quiet'],
  files: toolFiles,
}

const computerAt = { hostId: 'h1', host: 'mac', app: { id: 'com.apple.Numbers', name: 'Numbers' } }
export const view: CliComputerView = {
  ...computerAt,
  window: { id: 7, title: 'December table', width: 800, height: 600 },
  tree: '0 window December table\n\t1 button Save',
  total: 2,
  shown: 2,
  cut: false,
  partial: false,
  shot: null,
}
export const acted = { state: 'sent', verified: true, front: false, view } as const
const windows = [{ id: 7, title: 'December table', width: 800, height: 600, main: true, minimized: false }]
function computerReply(name: string): unknown {
  switch (name) {
    case 'apps':
      return {
        hostId: 'h1',
        host: 'mac',
        apps: [
          { ...computerAt.app, pid: 10, blocked: false },
          { id: 'com.apple.Terminal', name: 'Terminal', pid: 12, blocked: true },
        ],
      }
    case 'use':
      return { ...computerAt, running: true, state: 'allowed' }
    case 'open':
      return { ...computerAt, opened: true, front: false }
    case 'windows':
      return { ...computerAt, windows }
    case 'wait':
      return { found: true, view }
    case 'act':
      return acted
    default:
      return view
  }
}

export const videoJob: VideoJob = {
  id: '4f9d922d5c9a',
  kind: 'render',
  episode: '/p/ep/episode.json',
  status: 'done',
  out: '/p/ep/out.mp4',
  outputs: [
    { name: 'out.mp4', bytes: 2_621_440 },
    { name: 'out.srt', bytes: 512 },
  ],
  createdAt: 1,
  startedAt: 2,
  endedAt: 3,
}

function videoReply(pathname: string): unknown {
  const last = pathname.split('/').at(-1)!
  if (last === 'status') return { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: true }
  if (last === 'schema') return { schema: { kinds: ['card', 'chart'] } }
  if (last === 'check') return { ok: true, lines: 4, scenes: 5, audio: 'ok', totalSecs: 8.2, errors: [], warnings: [] }
  if (last === 'frame') return { out: '/tmp/frame.png', time: 12.5, frame: 375, scene: 2, kind: 'chart', totalSecs: 30 }
  if (last === 'draft') return { audio: '/p/ep/draft/audio', lines: 4, totalSecs: 8.2 }
  if (last === 'model')
    return {
      out: '/p/ep/part.glb',
      parts: [
        { name: 'bracket', size: [60, 44, 10.000000000000002], tris: 882 },
        { name: 'bolt', size: [17, 14.72243186433546, 26], tris: 212 },
      ],
      notes: [],
    }
  return last === 'jobs' ? { jobs: [videoJob] } : { job: videoJob }
}

const b64 = (s: string) => Buffer.from(s).toString('base64')
export const sceneFiles = { 'scene.json': '{"kit":1,"name":"pangyo-snow","title":"Pangyo"}', 'lib/a.js': 'export {}' }
export const sceneRow: Scene = {
  name: 'pangyo-snow',
  versions: [{ n: 2, hash: 'h', title: 'Pangyo', files: 2, bytes: 60, at: 2 }],
  createdAt: 1,
}
export const sceneShot = { n: 2, png: b64('PNG'), error: null, ready: true, fps: 59.7 }

function sceneReply(pathname: string, hasBody: boolean): unknown {
  if (pathname.endsWith('/shot')) return sceneShot
  if (pathname.endsWith('/files'))
    return {
      name: sceneRow.name,
      n: 2,
      files: Object.fromEntries(Object.entries(sceneFiles).map(([k, v]) => [k, b64(v)])),
    }
  return hasBody ? { scene: sceneRow, n: 2, same: false } : { scenes: [sceneRow] }
}
export const sceneFolder = (dir: string, files: Record<string, string> = sceneFiles) => toolFolder(dir, files)

/** A check result without errors. */
const designReply: CliDesignChecked = {
  report: {
    version: 1,
    conditions: { url: 'http://localhost:5173/settings', sizes: ['1440x900'], rules: ['contrast'], palette: null },
    groups: [],
    unknown: { contrast: 0, token: 0, frames: 0, canvas: 0, nodes: 0, focus: false },
    ignored: 0,
  },
  shots: [{ size: '1440x900', url: 'http://localhost:5173/settings', png: b64('PNG') }],
}

const size = { width: 1440, height: 900 }
const captureReply = {
  screens: { screens: [{ id: 'settings', name: { ko: 'Settings', en: 'Settings' }, size }] },
  shot: { screen: 'settings', name: 'Settings', size, shots: [{ png: b64('PNG'), at: 900 }] },
  menu: {
    menu: [{ label: 'Pitter', enabled: true, items: [{ label: 'Settings…', keys: 'CmdOrCtrl+,', enabled: true }] }],
  },
}

/** The response the server gives for each path. */
export function replyFor(url: string, hasBody = false): unknown {
  const { pathname } = new URL(url, 'http://x')
  if (pathname.includes('/scenes')) return sceneReply(pathname, hasBody)
  if (pathname.endsWith('/design/check')) return designReply
  if (pathname.includes('/capture/')) return captureReply[pathname.split('/')[4] as keyof typeof captureReply]
  if (pathname.includes('/video/'))
    return pathname.endsWith('/jobs') && hasBody ? { job: videoJob } : videoReply(pathname)
  if (pathname.includes('/computer/')) return computerReply(pathname.split('/').at(-1)!)
  if (/\/tools\/[^/]+\/(run|source)$/.test(pathname)) return toolSource
  if (pathname.endsWith('/tools')) return hasBody ? { tool: toolRow, n: 1, same: false } : { tools: [toolRow] }
  if (pathname.includes('/tools/')) return { tool: toolRow }
  if (pathname.endsWith('/tasks')) return hasBody ? { started } : { tasks: [work] }
  if (/\/tasks\/[^/]+\/wait$/.test(pathname)) return { task: doneTask, timedOut: false }
  if (/\/tasks\/[^/]+\/stop$/.test(pathname))
    return { task: { ...work, state: 'halted' }, outcome: 'halted', queued: false }
  if (/\/tasks\/[^/]+\/retry$/.test(pathname)) return { started }
  if (pathname.includes('/tasks/')) return { task: work }
  if (pathname.endsWith('/browser/spaces')) return hasBody ? { space } : { spaces: [space] }
  if (/\/browser\/.*\/(login|handoff|wait)$/.test(pathname)) return { space }
  if (pathname.endsWith('/finish')) return { ok: true }
  if (pathname.endsWith('/runs')) return { runId: 'run_1', space }
  if (pathname.endsWith('/actions')) return { page: 'p1', receipt: { value: 'page "Pricing"' }, space }
  if (pathname.endsWith('/terminals'))
    return hasBody
      ? { made: { hostId: 'h1', host: 'mac', id: 'term_1', requestId: REQUEST } }
      : { hosts: [report], terminals: [terminal] }
  if (/\/sessions\/[^/]+\/(stop|close)$/.test(pathname)) return { halt }
  if (pathname.endsWith('/output')) return { output }
  if (pathname.endsWith('/input')) return { ok: true }
  if (pathname.endsWith('/close')) return { closed: { hostId: 'h1', host: 'mac', id: 'term_1', stopped: true } }
  if (pathname.endsWith('/hosts')) return { hosts: [hostRow] }
  if (pathname.endsWith('/worktrees/current')) return { worktree }
  if (pathname.endsWith('/worktrees')) return { hosts: [report], worktrees: [worktree] }
  if (pathname.endsWith('/messages') || (pathname.endsWith('/sessions') && hasBody)) return { sent }
  if (pathname.endsWith('/wait')) return { wait: { ...asked, status: 'done', outcome: 'success', shared: false } }
  if (pathname.endsWith('/entries'))
    return { read: { hostId: 'h1', host: 'mac', sessionId: 's1', kind: 'chat', entries: [], limited: false } }
  if (pathname.includes('/sessions')) return { hosts: [report], sessions: [session], self: null }
  return pathname.endsWith('/tickets') && !hasBody ? { tickets: [ticket] } : { ticket }
}
export type Call = { method: string; url: string; auth: string | null; body: unknown }

/** Runs commands with a temporary data folder and a fake server. If reply is an error, fetch throws it. */
export function rig(
  opts: {
    reply?: unknown
    /** Responses used in turn, one per call. */ replies?: (() => unknown)[]
    now?: () => number
    status?: number
    fail?: Error
    noFile?: boolean
    tty?: boolean
    stdin?: string
    me?: string
    exec?: Io['exec']
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'krill cli-'))
  if (!opts.noFile)
    writeFileSync(join(dir, 'cli.json'), JSON.stringify({ v: 1, url: 'http://127.0.0.1:47800', token: TOKEN }))
  const calls: Call[] = []
  let out = ''
  let err = ''
  const io: Io = {
    out: (s) => void (out += s),
    err: (s) => void (err += s),
    ...(opts.tty === undefined ? {} : { tty: opts.tty }),
    env: {
      PITTER_USER_DATA: dir,
      PITTER_TOOL_CACHE: join(dir, 'tool-cache'),
      ...(opts.me === undefined ? {} : { ORCA_AGENT_SESSION_ID: opts.me }),
    },
    home: '/nonexistent',
    platform: 'darwin',
    runtime: '/nonexistent/krill',
    cwd: '/p/krill/src',
    uuid: () => REQUEST,
    now: opts.now ?? Date.now,
    stdin: async () => opts.stdin ?? '',
    exec: opts.exec ?? (async () => ({ code: 0, timedOut: false, missing: false })),
    fetch: async (input, init) => {
      if (opts.fail) throw opts.fail
      calls.push({
        method: init?.method ?? 'GET',
        url: String(input),
        auth: new Headers(init?.headers).get('authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      const next = opts.replies?.shift()
      const reply = next ? next() : (opts.reply ?? replyFor(String(input), !!init?.body))
      return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), { status: opts.status ?? 200 })
    },
  }
  return { dir, io, calls, out: () => out, err: () => err }
}

/** The shape fetch throws (the reason is in cause). */
export const netError = (code: string) =>
  new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
