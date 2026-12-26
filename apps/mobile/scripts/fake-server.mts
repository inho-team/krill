// The test server the app connects to when viewed in a simulator. Attaches a fake orca to the real pitter server code. It does not touch the real orca or its settings.
// Run: pnpm --filter @pitter/mobile fake-server
// Control: curl -X POST http://127.0.0.1:47990/<code|revoke|need|calm|cut|join|ask|mute|viewonly|pushfail|pushok|conflict|flow|dmask|dmflow|approve|browse|handoff|login|keep|mytab|mypopup|myblock|sshsend|sshpause|sshedit|sshdrop|sshrekey>
// To run it alongside another test server, change the ports with FAKE_APP_PORT and FAKE_CONTROL_PORT.
// Channels are answered in front of the app port. The fake orca has no chat for a Bot to answer in, so progress and answers follow a fixed script (the rules come from protocol).
// Chats are in talks below. Allowing one approval brings the next right away (to check double taps).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createServer, request, type IncomingMessage } from 'node:http'
import { connect as connectTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  encodeDeviceFrame,
  applyChannelAction,
  ChannelAction,
  ChannelError,
  emptyChannels,
  isPendingAsk,
  type AgentItem,
  type AgentModel,
  type AgentSummary,
  type AwakeSetting,
  type ChannelRun,
  type DeviceSummary,
  type Member,
  type TeamsSnapshot,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import type { QueuedCard, TerminalStreamSink } from '@pitter/orca-client'
import { withImages } from '../../../packages/orca-client/src/chat-image.js'
import { QueuedChanged, QueuedGone } from '../../../packages/orca-client/src/errors.js'
import WebSocket from 'ws'
import { startPitterServer } from '../../../packages/server/src/index.js'
import { deviceFakes, fakeServeSim } from '../../../packages/server/test/device-fakes.js'
import { fakeDaemon } from '../../../packages/server/test/fake-daemon.js'
import { fakeOrca } from '../../../packages/server/test/fake-orca.js'
import { SAFE_WRITE_CAPABILITY } from '../../../packages/orca-client/src/files.js'
import { approvalItem, members, sessions, talks, teams, tickets, trees } from '../test/fixture.js'
import { realBrowser, samplePages } from './fake-browser.mjs'
import { fakeCalendar } from './fake-calendar.mjs'
import { fakeSecrets, seedConnections } from './fake-connections.mjs'
import { fakeKnowledge, seedKnowledge } from './fake-knowledge.mjs'
import { fakePushKeys, pushToSimulator } from './fake-push.mjs'
import { sampleFiles } from './fake-files.mjs'
import { sampleGit } from './fake-git.mjs'

const APP_PORT = Number(process.env.FAKE_APP_PORT ?? 47991)
const CONTROL_PORT = Number(process.env.FAKE_CONTROL_PORT ?? 47990)
/** The port the real server listens on. The app comes in through the front end on APP_PORT. */
const INNER_PORT = APP_PORT + 100
const TOKEN = 'fake-server'
const NAMES = ['laptop', 'pc'] as const

let nextSession = ''
let opened = 0
/** When on, the computer does not reply. For viewing requests whose outcome is unknown. */
let mute = false
const silent = () => new Promise<never>(() => undefined)
const started: Pick<AgentSummary, 'sessionId' | 'worktreeId' | 'agent' | 'title'>[] = []
const store = new Map(Object.entries(talks()))
const talkOf = (id: string): AgentItem[] => {
  const all = store.get(id) ?? []
  store.set(id, all)
  return all
}
/** Opens a real shell for each terminal. Python makes the pty. Settings in the real home folder are not read. */
type Shell = { child: ChildProcess; past: string; sinks: Set<TerminalStreamSink>; size: Size; tty?: string }
type Size = { cols: number; rows: number }
const shells = new Map<string, Shell>()
const shellHome = mkdtempSync(join(tmpdir(), 'pitter-shell-'))
const resize = (s: Shell, size: Size) => {
  s.size = size
  if (s.tty) execFile('stty', ['-f', s.tty, 'cols', String(size.cols), 'rows', String(size.rows)], () => undefined)
}
const shell = (id: string): Shell => {
  const old = shells.get(id)
  if (old) return old
  const env = { HOME: shellHome, PATH: process.env.PATH, TERM: 'xterm-256color', LANG: 'ko_KR.UTF-8', PS1: '%1~ %# ' }
  const child = spawn('python3', ['-c', 'import pty; pty.spawn(["/bin/zsh", "-f"])'], { cwd: shellHome, env })
  const s: Shell = { child, past: '', sinks: new Set(), size: { cols: 80, rows: 24 } }
  shells.set(id, s)
  const text = new TextDecoder()
  child.stdout.on('data', (d: Buffer) => {
    const data = text.decode(d, { stream: true })
    s.past = (s.past + data).slice(-200_000)
    for (const sink of s.sinks) sink.onData(data)
  })
  child.on('exit', () => {
    shells.delete(id)
    for (const sink of s.sinks) sink.onEnd({ reason: 'end' })
  })
  setTimeout(() => {
    execFile('sh', ['-c', `ps -o tty= -p $(pgrep -P ${child.pid})`], (_e, out) => {
      if (!out.trim()) return
      s.tty = `/dev/${out.trim()}`
      resize(s, s.size)
    })
  }, 300)
  return s
}
let nextTerminal = 0
const extra: { handle: string; worktreeId: string; title: string; live: true }[] = []
const working = new Set(['release'])
const push = (id: string, item: AgentItem) => {
  const all = talkOf(id)
  const at = all.findIndex((x) => x.id === item.id)
  if (at < 0) all.push(item)
  else all[at] = item
  for (const s of fake.agentStreams)
    if (s.sessionId === id && !s.closed) s.sink.onBatch({ items: [item], removed: [], working: working.has(id) })
}
/** Uploaded images. They are read again from the chat. */
const uploads = new Map<string, Buffer>()
/** Waiting messages. When the current work ends, they are sent from the front. */
const queues = new Map<string, QueuedCard[]>()
let queued = 0
const queueOf = (id: string): QueuedCard[] => {
  const q = queues.get(id) ?? []
  queues.set(id, q)
  return q
}
const tellQueue = (id: string) => {
  for (const s of fake.agentStreams)
    if (s.sessionId === id && !s.closed)
      s.sink.onBatch({
        items: [],
        removed: [],
        working: working.has(id),
        queue: { cards: [...queueOf(id)], paused: false },
      })
}
/** A message starting with 'slowly' takes 40 seconds. Meanwhile, waiting messages can be handled. */
const say = (id: string, text: string, images: string[] = []) => {
  const n = talkOf(id).length
  const names = images.map((p) => p.replace(/^\/store\/\d+-/, ''))
  push(
    id,
    withImages({ id: `said${n}`, revision: 1, kind: 'user', text, ...(names.length ? { files: names } : {}) }, images),
  )
  working.add(id)
  push(id, { id: `reply${n}`, revision: 1, kind: 'assistant', text: '**Checked**. ' })
  settle()
  setTimeout(
    () => {
      working.delete(id)
      push(id, { id: `reply${n}`, revision: 2, kind: 'assistant', text: `**Checked**. Received: ${text}` })
      settle()
      const next = queueOf(id).shift()
      if (!next) return
      tellQueue(id)
      say(id, next.text)
    },
    text.startsWith('slowly') ? 40_000 : 4000,
  )
}
const MODELS: AgentModel[] = [
  {
    id: 'opus',
    label: 'Claude Opus',
    isDefault: true,
    defaultEffort: 'medium',
    efforts: ['low', 'medium', 'high'].map((value) => ({ value, label: value })),
  },
  { id: 'sonnet', label: 'Claude Sonnet', isDefault: false, efforts: [] },
]
const chosen = new Map<string, { model?: string; effort?: string; permissionMode?: string }>()
const optionsOf = (id: string) => {
  const now = chosen.get(id) ?? { model: 'opus', effort: 'medium', permissionMode: 'ask' }
  chosen.set(id, now)
  return now
}
/** A session with everything answered goes back to work. */
const settle = () => publish((s) => s)
/** Tests visuals in answers: color variables, a height changed by script, links, and an attempt to navigate elsewhere. */
const VISUALS: Record<string, string> = {
  'plan.html': `<body style="margin:0;padding:16px;font-family:var(--font-sans);background:var(--background);color:var(--foreground)">
<h3 style="margin:0 0 8px">Release order</h3>
<div style="display:flex;gap:8px">${['Build', 'Sign', 'Notarize', 'Publish'].map((x, i) => `<div style="flex:1;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card)"><b style="color:var(--chart-${i + 1})">${i + 1}</b><br>${x}</div>`).join('')}</div>
<p><a href="https://example.com/release">Open release document</a> · <a href="javascript:location.href='https://example.com/moved'">Navigate away</a></p>
<button onclick="document.getElementById('more').hidden=false">Show more</button>
<div id="more" hidden style="height:300px;margin-top:8px;background:var(--muted);border-radius:var(--radius);padding:12px">Area added by script</div>
</body>`,
  'local.html': `<body style="margin:0;padding:16px;font-family:var(--font-sans);color:var(--foreground)">
<p>A visual with a local image. Scripts do not run.</p><p id="s">Script did not run</p>
<script>document.getElementById('s').textContent='Script ran (should be blocked)'</script>
<a href="https://example.com/allowed">Allowed link</a> · <a href="https://example.com/other">Link not allowed</a></body>`,
}
talkOf('assistant').push({
  id: 'a-visual',
  revision: 1,
  kind: 'assistant',
  parts: [
    { kind: 'text', text: 'I made a visual of the release order.' },
    { kind: 'visual', file: 'plan.html', title: 'Release order' },
    { kind: 'visual', file: 'local.html', title: 'Local image' },
    { kind: 'visual', file: 'gone.html', title: 'Missing visual' },
    { kind: 'visual', file: 'many.html', title: 'Too many visuals', over: true },
  ],
})

const fake = fakeOrca({
  readAgentVisual: async (_c, _session, file) => {
    const html = VISUALS[file]
    if (!html) return { ok: false, reason: 'missing' }
    const isolated = file === 'local.html'
    return { ok: true, html, isolated, links: isolated ? ['https://example.com/allowed'] : [] }
  },
  openTerminalStream: async (_c, handle, opts, sink) => {
    const s = shell(handle)
    s.sinks.add(sink)
    setTimeout(() => sink.onSnapshot({ serialized: s.past, cols: opts.cols, rows: opts.rows }), 100)
    return { close: () => s.sinks.delete(sink) } as never
  },
  sendInput: async (_c, handle, data) => {
    console.log(`input ${handle} ${JSON.stringify(data)}`)
    shell(handle).child.stdin!.write(data)
  },
  resizeForClient: async (_c, handle, _id, size) => {
    const s = shell(handle)
    if (size !== 'restore') resize(s, size)
    return { mode: size === 'restore' ? 'desktop-fit' : 'mobile-fit', ...s.size } as never
  },
  createTerminal: async (_c, worktreeId) => {
    const handle = `new-terminal-${++nextTerminal}`
    extra.push({ handle, worktreeId, title: `zsh ${nextTerminal}`, live: true })
    return { handle }
  },
  closeTerminal: async (_c, handle) => {
    extra.splice(0, extra.length, ...extra.filter((x) => x.handle !== handle))
    shells.get(handle)?.child.kill()
  },
  createAgentSession: async (
    _c: unknown,
    a: { text: string; worktreeId: string; agent: string; model?: string; effort?: string; permissionMode?: string },
  ) => {
    const sessionId = nextSession || `new-${++opened}`
    // Make the values chosen at the start show in the chat settings.
    const model = a.model ?? 'opus'
    chosen.set(sessionId, {
      model,
      effort: a.effort ?? MODELS.find((m) => m.id === model)?.defaultEffort ?? '',
      permissionMode: a.permissionMode ?? 'ask',
    })
    if (!nextSession) {
      started.push({
        sessionId,
        worktreeId: a.worktreeId,
        agent: a.agent,
        title: a.text.split('\n').at(-1)!.slice(0, 40),
      })
      talkOf(sessionId).push({ id: 'u0', revision: 1, kind: 'user', text: a.text })
      setTimeout(() => settle(), 50)
    }
    return { sessionId, fence: 1 } as never
  },
  // When starting with files attached, make an empty chat first and then send the first message.
  createEmptyAgentSession: async (
    _c: unknown,
    a: {
      sessionId: string
      worktreeId: string
      agent: string
      model?: string
      effort?: string
      permissionMode?: string
    },
  ) => {
    const model = a.model ?? 'opus'
    chosen.set(a.sessionId, {
      model,
      effort: a.effort ?? MODELS.find((m) => m.id === model)?.defaultEffort ?? '',
      permissionMode: a.permissionMode ?? 'ask',
    })
    started.push({
      sessionId: a.sessionId,
      worktreeId: a.worktreeId,
      agent: a.agent,
      title: 'Task handed over with files',
    })
    setTimeout(() => settle(), 50)
  },
  openAgentStream: async (_c, sessionId, sink) => {
    const s = { sessionId, sink, closed: false }
    fake.agentStreams.push(s)
    setTimeout(
      () =>
        sink.onPage({
          items: [...talkOf(sessionId)],
          fence: 1,
          working: working.has(sessionId),
          queue: { cards: [...queueOf(sessionId)], paused: false },
        } as never),
      150,
    )
    return { close: () => (s.closed = true) } as never
  },
  attachAgentFiles: async (_c, a) => {
    // Keep images so they can be read again; keep only the names of the rest.
    const images: string[] = []
    const others: string[] = []
    for (const f of a.files) {
      if (!/\.(png|jpe?g|gif|webp|heic)$/i.test(f.name)) {
        others.push(f.name)
        continue
      }
      const path = `/store/${uploads.size}-${f.name}`
      uploads.set(path, f.bytes)
      images.push(path)
    }
    console.log(`attached to ${a.sessionId}: ${images.length} images, ${others.length} files`)
    return { text: [a.text, ...others.map((n) => `[${n}]`)].filter(Boolean).join('\n'), images }
  },
  readChatImage: async (_c, _worktree, path) => {
    const bytes = uploads.get(path)
    if (!bytes) return { ok: false }
    const type = /\.png$/i.test(path) ? 'image/png' : /\.gif$/i.test(path) ? 'image/gif' : 'image/jpeg'
    return { ok: true, mimeType: type, data: bytes.toString('base64') }
  },
  sendAgentMessage: async (_c, id, _f, text, images, how) => {
    if (mute) return silent()
    // Hold messages that arrive while working.
    if (working.has(id) && how?.queue) {
      queueOf(id).push({
        id: `q${++queued}`,
        text,
        version: '1',
        state: 'waiting',
        held: false,
        editable: true,
        tail: '',
      })
      tellQueue(id)
    } else say(id, text, images)
    return { fence: 1 } as never
  },
  changeQueue: async (_c, id, _f, a) => {
    if (mute) return silent()
    const q = queueOf(id)
    if (a.op === 'resume') return
    const at = q.findIndex((m) => m.id === a.messageId)
    if (at < 0) throw new QueuedGone()
    const card = q[at]!
    if (a.op === 'edit') {
      if (a.version !== card.version) throw new QueuedChanged()
      q[at] = { ...card, text: a.text, version: String(Number(card.version) + 1) }
    } else if (a.op === 'move') {
      const anchor = q.findIndex((m) => m.id === a.anchorId)
      if (anchor < 0) throw new QueuedChanged()
      q.splice(at, 1)
      q.splice(q.findIndex((m) => m.id === a.anchorId) + (a.side === 'after' ? 1 : 0), 0, card)
    } else {
      q.splice(at, 1)
      if (a.op === 'send') say(id, card.text)
    }
    tellQueue(id)
  },
  agentOptions: async (_c, id) => ({ models: MODELS, current: optionsOf(id) }),
  agentModelCatalog: async () => MODELS,
  setAgentOption: async (_c, id, _f, key, value) => {
    if (mute) return silent()
    console.log(`setting ${id} ${key} → ${value}`)
    const now = optionsOf(id)
    now[key] = value
    // Changing the model returns the reasoning effort to that model's default.
    if (key === 'model') now.effort = MODELS.find((m) => m.id === value)?.defaultEffort ?? ''
    if (!now.effort) delete now.effort
  },
  stopAgent: async (_c, id) => {
    working.delete(id)
    push(id, { id: `t${talkOf(id).length}`, revision: 1, kind: 'turn', label: 'interrupted' })
    settle()
    return undefined as never
  },
  respondApproval: async (_c, id, _f, a) => {
    if (mute) return silent()
    const item = talkOf(id).find((x) => x.id === a.itemId)!
    console.log(`approval ${id}/${a.itemId} → ${a.optionId}`)
    push(id, {
      ...item,
      revision: item.revision + 1,
      approval: { ...item.approval!, state: 'resolved', selected: a.optionId },
    })
    settle()
    return undefined as never
  },
  respondQuestion: async (_c, id, _f, a) => {
    if (mute) return silent()
    const item = talkOf(id).find((x) => x.id === a.itemId)!
    console.log(`answer ${id}/${a.itemId} → ${JSON.stringify(a.answers)}`)
    push(id, { ...item, revision: item.revision + 1, ask: { ...item.ask!, state: 'resolved', answers: a.answers } })
    settle()
    return undefined as never
  },
})
// Tell devices apart by the address they connect from.
fake.deps.pairFromCode = async (code) => ({
  connection: { endpoint: `ws://${code.split('?')[1]}` } as never,
  status: { runtimeId: 'r', appVersion: '1.4.310', runtimeProtocolVersion: 3 },
})
const nameOf = (conn: { endpoint: string }) => NAMES.find((n) => conn.endpoint === `ws://${n}`)!
fake.deps.listRepos = async (conn) =>
  trees[nameOf(conn)]!.map((r) => ({ id: r.id, name: r.name, path: `/p/${r.name}`, hidden: false }))
fake.deps.listWorktrees = async (conn) => ({
  truncated: false,
  worktrees: trees[nameOf(conn)]!.flatMap((r) =>
    r.worktrees.map((w) => ({ id: w.id, repoId: r.id, branch: w.branch, path: `/p/${w.id}`, isMain: w.isMain })),
  ),
})
// Make created and deleted worktrees show in the list.
fake.deps.createWorktree = async (conn, a) => {
  const repo = trees[nameOf(conn)]!.find((r) => r.id === a.repoId)!
  const had = repo.worktrees.some((w) => w.id === a.name)
  if (!had) repo.worktrees.push({ id: a.name, branch: a.name, isMain: false, displayName: a.name, terminals: [] })
  return { id: a.name, branch: a.name, path: `/p/${a.name}`, setupSkipped: false, baseChanged: false }
}
fake.deps.removeWorktree = async (conn, a) => {
  for (const r of trees[nameOf(conn)]!) r.worktrees = r.worktrees.filter((w) => w.id !== a.worktreeId)
  return { state: 'removed', branch: a.deleteBranch ? 'deleted' : 'kept', scriptSkipped: false }
}
fake.deps.listTerminals = async (conn) => [
  ...trees[nameOf(conn)]!.flatMap((r) =>
    r.worktrees.flatMap((w) =>
      w.terminals.map((x) => ({ handle: x.id, worktreeId: w.id, title: x.title, live: true })),
    ),
  ),
  ...(nameOf(conn) === 'laptop' ? extra : []),
]

// Every worktree shows the same test files.
const { root: fileRoot, ...diskFiles } = sampleFiles()
Object.assign(fake.deps.files, diskFiles)
console.log(`test files: ${fileRoot}`)
// Turn that folder into a repository and answer changes and commits with real git.
const { failPush, makeConflict, ...diskGit } = sampleGit(fileRoot)
// The app can edit files only if this looks like an orca that knows conditional saves.
const connect = fake.deps.hostConnection
fake.deps.hostConnection = (...args) => {
  const conn = connect(...args)
  const start = conn.start.bind(conn)
  conn.start = () => {
    start()
    if (conn.state.kind === 'connected')
      conn.state.capabilities = [
        SAFE_WRITE_CAPABILITY,
        'agent-session.queued-messages.v2',
        'agent-session.queued-message-edit.v1',
        'agent-session.queued-message-reorder.v1',
        'agent-session.permission-modes.v1',
        'agent-session.attachments.v1',
      ]
  }
  return conn
}
fake.deps.localPairingCode = async () => 'orca://pair?laptop'
Object.assign(fake.deps.git, diskGit)

// Imitates a simulator. The screen is an ffmpeg test pattern (JPEG), and received input is only logged.
const devs = deviceFakes()
const sim = await fakeServeSim()
devs.state.devices = [
  { backend: 'ios', id: 'FAKE-0001', name: 'iPhone Test', state: 'Booted' },
  { backend: 'ios', id: 'FAKE-0002', name: 'iPad Test', state: 'Shutdown' },
]
devs.state.openPort = sim.openPort
devs.state.attach = async (p) => sim.attach(p.device)
Object.assign(fake.deps, devs.deps)
// On rotation, only the direction is reported, like the real serve-sim. The image still arrives in portrait.
const { emulator } = fake.deps
fake.deps.emulator = {
  ...emulator,
  rotate: async (conn, device, orientation) => {
    await emulator.rotate(conn, device, orientation)
    sim.turn((sim.ctl.orientation = orientation))
  },
}
{
  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-re',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=390x844:rate=5',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      '-q:v',
      '6',
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  let rest = Buffer.alloc(0)
  let seen = { inputs: 0, calls: 0 }
  ffmpeg.stdout.on('data', (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk])
    // A JPEG ends with FFD9. An FF inside image data is followed by 00, so there is no clash.
    for (let end = rest.indexOf(Buffer.from([0xff, 0xd9])); end >= 0; end = rest.indexOf(Buffer.from([0xff, 0xd9]))) {
      void sim.push(rest.subarray(0, end + 2))
      rest = rest.subarray(end + 2)
    }
    for (const b of sim.inputs.slice(seen.inputs)) console.log('device input', b.toString('hex').slice(0, 60))
    for (const c of devs.calls.slice(seen.calls))
      if (['type', 'button', 'rotate'].includes(c.method))
        console.log('device input', c.method, JSON.stringify(c.args.slice(1)))
    seen = { inputs: sim.inputs.length, calls: devs.calls.length }
  })
  process.on('exit', () => ffmpeg.kill())
}
// A new worktree whose name starts with clean has no changes, so it can be deleted from the phone.
fake.deps.git.status = async (conn, worktreeId) => {
  const real = await diskGit.status(conn, worktreeId)
  return worktreeId.startsWith('clean') ? { ...real, branch: worktreeId, changes: [] } : real
}

// Imitates the keep-awake that the desktop app passes in. It does not check whether agents are working.
let awakeNow: AwakeSetting = { mode: 'agents', screen: false }
const chrome = await realBrowser()
const site = await samplePages()
const dataDir = mkdtempSync(join(tmpdir(), 'pitter-fake-'))
fakePushKeys(dataDir)
const server = await startPitterServer({
  ...(chrome ? { browser: chrome } : {}),
  awake: {
    get: () => ({ ...awakeNow, active: awakeNow.mode === 'on' }),
    set: (s) => ((awakeNow = s), { ...s, active: s.mode === 'on' }),
  },
  dataDir,
  pushApns: pushToSimulator,
  sessionToken: TOKEN,
  port: 0,
  externalPort: INNER_PORT,
  cloudflarePort: 0,
  cliPort: 0,
  tailscale: null,
  orca: fake.deps,
  calendar: fakeCalendar(),
  knowledge: fakeKnowledge(dataDir),
  secrets: fakeSecrets,
})
const call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await fetch(`${server.url}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return (await r.json()) as T
}
await call('PATCH', '/remote', { enabled: true })
await seedKnowledge(call, async (name, bytes) => {
  const r = await fetch(`${server.url}/api/v1/files?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}` },
    body: bytes,
  })
  return ((await r.json()) as { id: string }).id
})

let sshShells = 0
const ssh = await seedConnections(call, (stream, size) => {
  const s = shell(`ssh${++sshShells}`)
  resize(s, size)
  const sink: TerminalStreamSink = {
    onSnapshot: () => undefined,
    onData: (d) => void stream.write(d),
    onEnd: () => (stream.exit(0), stream.end()),
  }
  s.sinks.add(sink)
  stream.on('data', (d: Buffer) => s.child.stdin?.write(d))
  stream.on('close', () => (s.sinks.delete(sink), s.child.kill()))
  return (cols, rows) => resize(s, { cols, rows })
})

const ids: Record<string, string> = {}
for (const [name, label] of [
  ['laptop', 'Laptop'],
  ['pc', 'Work PC'],
])
  // The laptop is this computer, where Pitter runs. Chats of browser spaces are looked up only on this computer.
  ids[name!] = (
    name === 'laptop'
      ? await call<{ id: string }>('POST', '/hosts/local', { name: label })
      : await call<{ id: string }>('POST', '/hosts', { name: label, pairingCode: `orca://pair?${name}` })
  ).id

/** Creates team members and binds them to sessions. Binding goes over WebSocket, as the screens do. */
/** When on, screens are view only (no permission to control). */
let viewOnly = false
// Attach a fake daemon with a screen module to the work PC. The screen is an ffmpeg test pattern, and received input is only logged.
const SCREEN_SIZE = { width: 1280, height: 800 }
/** Cuts an Annex-B stream into single NALs. The remaining tail is joined to the next data. */
const splitNals = (buf: Buffer): { nals: Buffer[]; rest: Buffer } => {
  const starts: number[] = []
  for (let i = 0; i + 3 < buf.length; i++)
    if (buf[i] === 0 && buf[i + 1] === 0 && (buf[i + 2] === 1 || (buf[i + 2] === 0 && buf[i + 3] === 1))) {
      starts.push(i)
      i += 2
    }
  if (starts.length < 2) return { nals: [], rest: buf }
  const nals = starts.slice(0, -1).map((at, i) => buf.subarray(at, starts[i + 1]))
  return { nals, rest: buf.subarray(starts[starts.length - 1]!) }
}
const screenDaemon = await fakeDaemon({
  platform: 'darwin',
  screen: { enabled: true, permission: { screen: true, input: true } },
  onScreen: (socket) => {
    const status = () =>
      socket.send(JSON.stringify({ type: 'status', state: 'live', ...SCREEN_SIZE, canControl: !viewOnly }))
    status()
    const pings = setInterval(() => (socket.ping(), status()), 5000)
    const ffmpeg = spawn(
      'ffmpeg',
      [
        ['-loglevel', 'error', '-re', '-f', 'lavfi'],
        ['-i', `testsrc2=size=${SCREEN_SIZE.width}x${SCREEN_SIZE.height}:rate=15`],
        ['-c:v', 'libx264', '-threads', '1', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p'],
        // One frame must be one NAL so that frames can be sent separately.
        ['-tune', 'zerolatency', '-x264-params', 'keyint=30:sliced-threads=0', '-f', 'h264', '-'],
      ].flat(),
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    let rest: Buffer = Buffer.alloc(0)
    let config: Buffer[] = []
    let frames = 0
    const frame = (kind: 2 | 3 | 4, data: Buffer) =>
      socket.send(encodeDeviceFrame(kind, SCREEN_SIZE.width, SCREEN_SIZE.height, (frames * 1000) / 15, data))
    ffmpeg.stdout.on('data', (chunk: Buffer) => {
      const cut = splitNals(Buffer.concat([rest, chunk]))
      rest = cut.rest
      for (const nal of cut.nals) {
        const type = nal[nal[2] === 1 ? 3 : 4]! & 0x1f
        if (type === 7 || type === 8) {
          config.push(nal)
          if (type === 8) frame(2, Buffer.concat(config.splice(0)))
        } else if (type === 5 || type === 1) {
          frames++
          frame(type === 5 ? 3 : 4, nal)
        }
      }
    })
    socket.on('message', (raw) => {
      const text = String(raw)
      if (!text.includes('"ack"')) console.log(`screen input ${text}`)
    })
    socket.on('close', () => {
      clearInterval(pings)
      ffmpeg.kill()
    })
  },
})
await call('PUT', `/hosts/${ids.pc}/daemon`, { code: screenDaemon.codeText() })

const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`)
await new Promise((r) => ws.once('open', r))
const made = new Map<string, string>()
let people: Member[] = []
/** Teams that can be called with @ in a channel. */
let squads: TeamsSnapshot['teams'] = []
for (const m of members) {
  // The reply to a create is the full list of teams and members.
  const all = await call<TeamsSnapshot>('POST', '/members', {
    name: m.name,
    engine: m.engine,
    color: m.color,
    role: m.role,
  })
  const id = all.members.find((x) => x.name === m.name)!.id
  people = all.members
  made.set(m.id, id)
  if (!m.session) continue
  nextSession = m.session.sessionId
  const done = new Promise((r) => ws.on('message', (d) => String(d).includes('agent.created') && r(undefined)))
  const { hostId, worktreeId } = m.session
  ws.send(
    JSON.stringify({
      v: 1,
      type: 'agent.create',
      reqId: m.id,
      hostId: ids[hostId],
      worktreeId,
      agent: 'claude',
      text: 'Start',
      memberId: id,
    }),
  )
  await done
}
for (const x of teams) {
  const all = await call<TeamsSnapshot>('POST', '/teams', { name: x.name, color: x.color })
  const team = all.teams.find((v) => v.name === x.name)!
  const now = await call<TeamsSnapshot>('PATCH', `/teams/${team.id}`, {
    memberIds: x.memberIds.map((id) => made.get(id)),
    leadId: made.get(x.leadId!),
  })
  squads = now.teams
}
for (const x of tickets)
  await call('POST', '/tickets', {
    title: x.title,
    status: x.status,
    assigneeId: x.assigneeId ? made.get(x.assigneeId) : null,
  })

/** Needs an answer if any item is waiting; in progress if working. */
const statusOf = (s: AgentSummary) =>
  talkOf(s.sessionId).some(isPendingAsk) ? 'attention' : working.has(s.sessionId) ? 'working' : 'idle'
const publish = (change: (s: AgentSummary) => AgentSummary = (s) => s) => {
  const all = sessions(Date.now())
  for (const name of NAMES)
    fake.statusSubs
      .findLast((s) => s.hostId === ids[name] && !s.closed)
      ?.sink.onSnapshot(
        [
          ...all[name]!,
          ...started
            .filter(
              (s) => trees[name]!.some((r) => r.worktrees.some((w) => w.id === s.worktreeId)) && name === 'laptop',
            )
            .map((s) => ({ ...s, hostId: name, status: 'idle' as const, updatedAt: Date.now() })),
        ].map((s) => change({ ...s, hostId: ids[name]!, status: statusOf(s) })),
      )
}
nextSession = ''
publish()

// Channels. After a message is posted, the assigned Bot works for a moment and answers in the thread.
const chan = emptyChannels()
const who = (id: string) => people.find((m) => m.id === made.get(id))!
const at = (name: string, worktreeId: string) => ({ hostId: ids[name]!, worktreeId })
const bump = () => void chan.revision++
/** Imitates a Bot working and answering. */
const work = (run: ChannelRun) => {
  const member = people.find((m) => m.id === run.memberId)!
  const root = chan.messages.find((m) => m.id === run.messageId)!
  setTimeout(() => {
    run.state = 'running'
    bump()
  }, 1200)
  setTimeout(() => {
    run.state = 'done'
    chan.messages.push({
      id: crypto.randomUUID(),
      roomId: root.roomId,
      threadId: root.threadId,
      author: member.id,
      name: member.name,
      text: `**Checked**. Received: ${root.text}`,
      at: Date.now(),
      targets: [],
      runId: run.id,
    })
    bump()
  }, 5000)
}
const postRoom = (roomId: string, text: string, threadId?: string) => {
  const id = crypto.randomUUID()
  applyChannelAction(chan, { kind: 'post', id, roomId, text, ...(threadId ? { threadId } : {}) }, people)
  return id
}
for (const [name, lead, rest] of [
  ['Release', 'seoha', ['taeo', 'harin']],
  ['Chatter', 'taeo', ['minjae']],
] as const)
  applyChannelAction(
    chan,
    {
      kind: 'room',
      room: {
        name,
        leadId: who(lead).id,
        participants: [
          { memberId: who(lead).id, ref: lead === 'seoha' ? at('laptop', 'release') : at('pc', 'main') },
          ...rest.map((id) => ({ memberId: who(id).id, ref: null })),
        ],
      },
    },
    people,
  )
const [release, chat] = chan.rooms
{
  const first = postRoom(release!.id, 'Please draft the 0.3.1 release notes.')
  const run = chan.runs.find((r) => r.messageId === first)!
  run.state = 'done'
  run.sessionId = 'release'
  chan.sessions.push({
    ...at('laptop', 'release'),
    sessionId: 'release',
    memberId: run.memberId,
    roomId: release!.id,
    threadId: first,
    agent: 'claude',
  })
  chan.messages.push({
    id: crypto.randomUUID(),
    roomId: release!.id,
    threadId: first,
    author: run.memberId,
    name: who('seoha').name,
    text: 'The draft is in `docs/release-0.3.1.md`.\n\n- 3 new features\n- 5 fixes',
    at: Date.now(),
    targets: [],
    runId: run.id,
  })
  postRoom(chat!.id, 'What should we have for lunch?')
  chan.runs.at(-1)!.state = 'running'
  bump()
}
/** The session opened by the DM thread with the member harin (Fix flaky upload test) waits for an answer. */
const dmAsk = () => {
  const roomId = `dm:${who('harin').id}`
  const threadId = postRoom(roomId, 'The upload test fails sometimes. Please fix it.')
  const run = chan.runs.find((r) => r.messageId === threadId)!
  const ref = at('pc', 'upload')
  Object.assign(run, { state: 'waiting', ref, sessionId: 'upload' })
  chan.sessions.push({ ...ref, sessionId: 'upload', memberId: run.memberId, roomId, threadId, agent: 'codex' })
  bump()
}
/** Posts a message that needs a workflow to be chosen, to a channel or DM. */
const flow = (roomId: string, text: string) => {
  const id = postRoom(roomId, text)
  const run = chan.runs.find((r) => r.messageId === id)!
  run.state = 'waiting'
  run.choices = [
    { id: 'wf-check', name: 'Pre-deploy check', updatedAt: Date.now(), approval: true, work: true },
    { id: 'wf-note', name: 'Summarize check results only', updatedAt: Date.now(), approval: false },
  ]
  bump()
  return { run: run.id }
}

/** Creates and runs a workflow that stops at a human check. The runner is the real server's. */
const approve = async () => {
  const owner = [...made.values()][0]
  const name = 'Deploy approval'
  const step = (id: string, kind: string, title: string, config = {}) => ({
    id,
    kind,
    title,
    sub: '',
    x: 0,
    y: 0,
    config,
  })
  const all = await call<WorkflowsSnapshot>('GET', '/workflows')
  const w =
    all.workflows.find((x) => x.name === name) ??
    (
      await call<WorkflowsSnapshot>('POST', '/workflows/ensure', {
        scope: 'member',
        ownerId: owner,
        process: {
          name,
          nodes: [
            step('n1', 'trigger.manual', 'Manual start'),
            step('n2', 'human.check', 'Confirm deploy', { prompt: 'Deploy 0.3.1?' }),
            step('n3', 'human.ask', 'Choose audience', {
              prompt: 'Who gets it first?',
              options: ['Internal', 'Everyone'],
            }),
            step('n4', 'action.notify', 'Notify phone', { text: 'The deploy has started' }),
            step('n5', 'action.notify', 'Report why it stopped', { text: 'The deploy was stopped' }),
          ],
          edges: [
            { id: 'e1', from: 'n1', to: 'n2' },
            { id: 'e2', from: 'n2', to: 'n3', label: 'Approve' },
            { id: 'e3', from: 'n2', to: 'n5', label: 'Reject' },
            { id: 'e4', from: 'n3', to: 'n4' },
          ],
        },
      })
    ).workflows.find((x) => x.name === name)!
  await call('POST', `/workflows/${w.id}/run`)
  return { workflow: w.id }
}

let lastSpace = ''
const space = () => {
  if (!lastSpace) throw new Error('Call browse first')
  return lastSpace
}
const lentTab = () => {
  const page = server.browser.snapshot().pages.find((p) => p.remote)
  if (!page) throw new Error('Bring over my tab on the phone first')
  return page.id
}
const browse = async () => {
  if (!chrome) throw new Error('chrome-headless-shell is missing. Run npx playwright install chromium-headless-shell')
  const agents = server.browserAgents
  lastSpace = agents.create({ name: 'Check order', me: 'release' }).id
  const run = agents.start(lastSpace)
  await agents.act(run.id, { open: site })
  await agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })
  run.end()
  return { space: lastSpace, site }
}

// Actions are chosen by a name from the address, so use a Map to allow only the fixed ones.
const actions = new Map<string, () => unknown>(
  Object.entries({
    code: () => call('POST', '/remote/code'),
    revoke: async () => {
      const list = await call<DeviceSummary[]>('GET', '/devices')
      for (const d of list) await call('DELETE', `/devices/${d.id}`)
      return { revoked: list.length }
    },
    devices: () => call('GET', '/devices'),
    // The PIN for testing the admin lock. Use nopin to remove it.
    pin: () => call('PUT', '/admin-lock/pin', { pin: '246810' }),
    nopin: () => call('DELETE', '/admin-lock/pin'),
    need: () =>
      publish((s) => (s.sessionId === 'release' ? { ...s, status: 'attention', lastMessage: 'Push it?' } : s)),
    calm: () => publish((s) => (s.status === 'attention' ? { ...s, status: 'idle' } : s)),
    /** Puts two approvals in a row on the release session. */
    ask: () => {
      const n = talkOf('release').length
      push('release', approvalItem(`p${n}`, 'git push origin release', 'git push origin docs/release-0.3.1-result'))
      push('release', approvalItem(`q${n}`, 'rm -rf dist', 'rm -rf dist && pnpm build'))
      settle()
    },
    mute: () => ({ mute: (mute = !mute) }),
    /** Makes screens view only, or undoes it. Takes effect when the screen is reopened. */
    viewonly: () => ({ viewOnly: (viewOnly = !viewOnly) }),
    /** Makes push get refused, or undoes it. */
    pushfail: () => failPush(true),
    pushok: () => failPush(false),
    /** Creates a state where a merge has stopped on conflicts. */
    conflict: () => makeConflict(),
    flow: () => flow(release!.id, '@태오 Please run the pre-deploy check.'),
    dmask: dmAsk,
    dmflow: () => flow(`dm:${who('minjae').id}`, 'Please run the pre-deploy check.'),
    /** Creates one workflow run to approve on the phone. */
    approve,
    /** An agent opens a browser space and works on the test page. */
    browse: () => browse(),
    /** The agent in the last space asks for a takeover or a sign-in. */
    handoff: () => server.browserAgents.handoff(space(), 'Please do the identity check on the payment screen for me.'),
    login: () => server.browserAgents.login(space(), 'example.com'),
    /** The agent finishes and leaves the page behind. */
    keep: () => server.browserAgents.keep(space()),
    /** Opens one of my tabs on the computer. On the phone it shows only after opening the admin lock (pin). */
    mytab: () => ({ id: server.browser.openMine(site).id }),
    /** A tab the phone is using opens a new window, or a new window gets blocked. */
    mypopup: () => chrome?.popup(lentTab(), `${site}next`),
    myblock: () => chrome?.block(lentTab(), 'https://ads.example/pop'),
    /** The test SSH server drops the connection or presents a different host key. */
    ...ssh,
    /** Closes and reopens the port the app connects to. */
    cut: () => call('PATCH', '/remote', { enabled: false }),
    join: () => call('PATCH', '/remote', { enabled: true }),
  }),
)
createServer((req: IncomingMessage, res) => {
  const act = actions.get((req.url ?? '').slice(1))
  if (typeof act !== 'function') return void res.writeHead(404).end()
  // Call it inside a promise so the server survives an action that throws right away.
  Promise.resolve()
    .then(act)
    .then(
      (v) => res.end(`${JSON.stringify(v ?? { ok: true })}\n`),
      (e: unknown) => res.writeHead(500).end(String(e)),
    )
}).listen(CONTROL_PORT, '127.0.0.1')

const read = (req: IncomingMessage) =>
  new Promise<string>((done) => {
    let text = ''
    req.on('data', (d) => (text += d)).on('end', () => done(text))
  })
// The front end the app connects to. Only channels are answered here; the channel skill list and the rest go to the real server.
createServer(async (req, res) => {
  const url = req.url ?? ''
  if (!url.startsWith('/api/v1/channels') || url === '/api/v1/channels/skills') {
    const inner = request(
      { host: '127.0.0.1', port: INNER_PORT, path: url, method: req.method, headers: req.headers },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers)
        r.pipe(res)
      },
    )
    inner.on('error', () => {
      // A server that refuses an upload sends its reply first and closes the connection. Keep that reply and drop the rest of the body.
      req.unpipe(inner).resume()
      if (!res.headersSent) res.writeHead(502).end()
    })
    return void req.pipe(inner)
  }
  const json = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (req.method === 'GET')
    return json(200, new URL(url, 'http://x').searchParams.get('revision') === String(chan.revision) ? null : chan)
  const action = ChannelAction.safeParse(JSON.parse((await read(req)) || 'null'))
  if (!action.success) return json(400, { code: 'bad_request', message: 'Check the channel input.' })
  try {
    if (action.data.kind === 'choose') {
      const run = chan.runs.find((r) => r.id === action.data.runId)
      if (!run?.choices) throw new ChannelError('This workflow choice was already made.')
      console.log(`workflow ${run.id} → ${action.data.workflowId} ${JSON.stringify(action.data.workspace ?? null)}`)
      delete run.choices
      run.state = 'queued'
      bump()
      work(run)
    } else {
      const before = new Set(chan.runs.map((r) => r.id))
      applyChannelAction(chan, action.data, people, squads)
      for (const run of chan.runs) if (!before.has(run.id)) work(run)
    }
    json(200, chan)
  } catch (e) {
    if (!(e instanceof ChannelError)) throw e
    json(400, { code: 'bad_request', message: e.message })
  }
})
  .on('upgrade', (req, socket, head) => {
    const inner = connectTcp(INNER_PORT, '127.0.0.1', () => {
      // The server accepts only connections whose origin matches its own address. Replace the front end's address with the inner one before passing it on.
      const inside = (x: string | undefined) => x?.replace(`:${APP_PORT}`, `:${INNER_PORT}`)
      const lines = Object.entries(req.headers).flatMap(([k, v]) =>
        [v].flat().map((x) => `${k}: ${k === 'origin' || k === 'host' ? inside(x) : x}`),
      )
      inner.write([`${req.method} ${req.url} HTTP/1.1`, ...lines, '', ''].join('\r\n'))
      inner.write(head)
      socket.pipe(inner).pipe(socket)
    })
    inner.on('error', () => socket.destroy())
    socket.on('error', () => inner.destroy())
  })
  .listen(APP_PORT, '127.0.0.1')
console.log(`app port ${APP_PORT}, control port ${CONTROL_PORT}`)
