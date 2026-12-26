// 앱을 시뮬레이터에서 볼 때 붙는 시험용 서버. 실제 pitter 서버 코드에 가짜 orca를 붙인다. 실사용 orca와 설정은 건드리지 않는다.
// 실행: pnpm --filter @pitter/mobile fake-server
// 조작: curl -X POST http://127.0.0.1:47990/<code|revoke|need|calm|cut|join|ask|mute|viewonly|pushfail|pushok|conflict|flow|dmask|dmflow|approve|browse|handoff|login|keep|mytab|mypopup|myblock|sshsend|sshpause|sshedit|sshdrop|sshrekey>
// 다른 시험용 서버와 함께 띄우려면 FAKE_APP_PORT, FAKE_CONTROL_PORT로 포트를 바꾼다.
// 채널은 앱 포트 앞에서 대신 답한다. 가짜 orca에는 Bot이 답할 대화가 없어, 진행 상태와 답을 정해 둔 대로 보인다(규칙은 protocol의 것을 쓴다).
// 대화는 아래 talks에 있다. 승인 하나를 허용하면 바로 다음 승인이 온다(두 번 누름 확인).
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
/** 실제 서버가 듣는 포트. 앱은 APP_PORT의 앞단을 거쳐 온다. */
const INNER_PORT = APP_PORT + 100
const TOKEN = 'fake-server'
const NAMES = ['laptop', 'pc'] as const

let nextSession = ''
let opened = 0
/** 켜면 컴퓨터가 답하지 않는다. 됐는지 모르는 요청을 본다. */
let mute = false
const silent = () => new Promise<never>(() => undefined)
const started: Pick<AgentSummary, 'sessionId' | 'worktreeId' | 'agent' | 'title'>[] = []
const store = new Map(Object.entries(talks()))
const talkOf = (id: string): AgentItem[] => {
  const all = store.get(id) ?? []
  store.set(id, all)
  return all
}
/** 터미널마다 진짜 셸을 연다. Python이 pty를 만든다. 실제 홈 폴더의 설정은 읽지 않는다. */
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
/** 올린 그림. 대화에서 다시 읽는다. */
const uploads = new Map<string, Buffer>()
/** 기다리는 말. 하던 일이 끝나면 맨 앞부터 보낸다. */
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
/** '천천히'로 시작하는 말은 40초 걸린다. 그동안 기다리는 말을 다룬다. */
const say = (id: string, text: string, images: string[] = []) => {
  const n = talkOf(id).length
  const names = images.map((p) => p.replace(/^\/store\/\d+-/, ''))
  push(
    id,
    withImages({ id: `said${n}`, revision: 1, kind: 'user', text, ...(names.length ? { files: names } : {}) }, images),
  )
  working.add(id)
  push(id, { id: `reply${n}`, revision: 1, kind: 'assistant', text: '**확인**했어요. ' })
  settle()
  setTimeout(
    () => {
      working.delete(id)
      push(id, { id: `reply${n}`, revision: 2, kind: 'assistant', text: `**확인**했어요. 받은 말: ${text}` })
      settle()
      const next = queueOf(id).shift()
      if (!next) return
      tellQueue(id)
      say(id, next.text)
    },
    text.startsWith('천천히') ? 40_000 : 4000,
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
/** 답이 다 풀린 세션은 다시 일한다. */
const settle = () => publish((s) => s)
/** 답 안의 그림 시험: 색 변수, 스크립트로 바뀌는 높이, 링크, 다른 곳으로 옮겨 가려는 시도. */
const VISUALS: Record<string, string> = {
  'plan.html': `<body style="margin:0;padding:16px;font-family:var(--font-sans);background:var(--background);color:var(--foreground)">
<h3 style="margin:0 0 8px">릴리스 순서</h3>
<div style="display:flex;gap:8px">${['빌드', '서명', '공증', '공개'].map((x, i) => `<div style="flex:1;padding:12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--card)"><b style="color:var(--chart-${i + 1})">${i + 1}</b><br>${x}</div>`).join('')}</div>
<p><a href="https://example.com/release">릴리스 문서 열기</a> · <a href="javascript:location.href='https://example.com/moved'">옮겨 가기</a></p>
<button onclick="document.getElementById('more').hidden=false">더 보기</button>
<div id="more" hidden style="height:300px;margin-top:8px;background:var(--muted);border-radius:var(--radius);padding:12px">스크립트로 늘어난 자리</div>
</body>`,
  'local.html': `<body style="margin:0;padding:16px;font-family:var(--font-sans);color:var(--foreground)">
<p>로컬 그림이 든 그림. 스크립트는 돌지 않는다.</p><p id="s">스크립트 안 돎</p>
<script>document.getElementById('s').textContent='스크립트가 돌았다(막혀야 한다)'</script>
<a href="https://example.com/allowed">허용된 링크</a> · <a href="https://example.com/other">허용되지 않은 링크</a></body>`,
}
talkOf('assistant').push({
  id: 'a-visual',
  revision: 1,
  kind: 'assistant',
  parts: [
    { kind: 'text', text: '릴리스 순서를 그림으로 정리했어요.' },
    { kind: 'visual', file: 'plan.html', title: '릴리스 순서' },
    { kind: 'visual', file: 'local.html', title: '로컬 그림' },
    { kind: 'visual', file: 'gone.html', title: '없는 그림' },
    { kind: 'visual', file: 'many.html', title: '넘친 그림', over: true },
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
    console.log(`입력 ${handle} ${JSON.stringify(data)}`)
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
    // 시작할 때 고른 값이 대화 설정에 보이게 한다.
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
  // 파일을 붙여 시작하면 빈 대화를 먼저 만들고 첫 말을 보낸다.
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
    started.push({ sessionId: a.sessionId, worktreeId: a.worktreeId, agent: a.agent, title: '파일과 함께 맡긴 일' })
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
    // 그림은 다시 읽을 수 있게 두고, 나머지는 이름만 남긴다.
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
    console.log(`첨부 ${a.sessionId} 그림 ${images.length}개, 파일 ${others.length}개`)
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
    // 일하는 중에 온 말은 맡아 둔다.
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
    console.log(`설정 ${id} ${key} → ${value}`)
    const now = optionsOf(id)
    now[key] = value
    // 모델을 바꾸면 추론 강도는 그 모델의 기본값으로 돌아간다.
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
    console.log(`승인 ${id}/${a.itemId} → ${a.optionId}`)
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
    console.log(`답 ${id}/${a.itemId} → ${JSON.stringify(a.answers)}`)
    push(id, { ...item, revision: item.revision + 1, ask: { ...item.ask!, state: 'resolved', answers: a.answers } })
    settle()
    return undefined as never
  },
})
// 어느 기기인지 접속 주소로 구분한다.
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
// 만들고 지운 워크트리가 목록에 보이게 한다.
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

// 모든 워크트리가 같은 시험 파일을 보인다.
const { root: fileRoot, ...diskFiles } = sampleFiles()
Object.assign(fake.deps.files, diskFiles)
console.log(`시험 파일: ${fileRoot}`)
// 그 폴더를 저장소로 만들어 변경과 커밋을 진짜 git으로 답한다.
const { failPush, makeConflict, ...diskGit } = sampleGit(fileRoot)
// 조건부 저장을 아는 orca처럼 보여야 앱이 파일을 고칠 수 있다.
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

// 시뮬레이터를 흉내 낸다. 화면은 ffmpeg의 시험 그림(JPEG)이고, 받은 입력은 기록만 한다.
const devs = deviceFakes()
const sim = await fakeServeSim()
devs.state.devices = [
  { backend: 'ios', id: 'FAKE-0001', name: 'iPhone 시험', state: 'Booted' },
  { backend: 'ios', id: 'FAKE-0002', name: 'iPad 시험', state: 'Shutdown' },
]
devs.state.openPort = sim.openPort
devs.state.attach = async (p) => sim.attach(p.device)
Object.assign(fake.deps, devs.deps)
// 돌리면 진짜 serve-sim처럼 방향만 알린다. 그림은 세로 그대로 온다.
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
    // JPEG 하나는 FFD9로 끝난다. 그림 자료 안의 FF는 00이 뒤따르므로 겹치지 않는다.
    for (let end = rest.indexOf(Buffer.from([0xff, 0xd9])); end >= 0; end = rest.indexOf(Buffer.from([0xff, 0xd9]))) {
      void sim.push(rest.subarray(0, end + 2))
      rest = rest.subarray(end + 2)
    }
    for (const b of sim.inputs.slice(seen.inputs)) console.log('기기 입력', b.toString('hex').slice(0, 60))
    for (const c of devs.calls.slice(seen.calls))
      if (['type', 'button', 'rotate'].includes(c.method))
        console.log('기기 입력', c.method, JSON.stringify(c.args.slice(1)))
    seen = { inputs: sim.inputs.length, calls: devs.calls.length }
  })
  process.on('exit', () => ffmpeg.kill())
}
// 이름이 clean으로 시작하는 새 워크트리는 변경이 없어 폰에서 지울 수 있다.
fake.deps.git.status = async (conn, worktreeId) => {
  const real = await diskGit.status(conn, worktreeId)
  return worktreeId.startsWith('clean') ? { ...real, branch: worktreeId, changes: [] } : real
}

// 데스크톱 앱이 넘기는 절전 방지를 흉내 낸다. 에이전트가 일하는지는 보지 않는다.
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
  ['laptop', '노트북'],
  ['pc', '작업용 PC'],
])
  // 노트북은 Pitter가 도는 이 컴퓨터다. 브라우저 공간의 대화는 이 컴퓨터에서만 찾는다.
  ids[name!] = (
    name === 'laptop'
      ? await call<{ id: string }>('POST', '/hosts/local', { name: label })
      : await call<{ id: string }>('POST', '/hosts', { name: label, pairingCode: `orca://pair?${name}` })
  ).id

/** 팀원을 만들고 세션에 묶는다. 묶기는 화면이 하는 것처럼 WebSocket으로 한다. */
/** 켜면 화면을 보기만 한다(조작 권한 없음). */
let viewOnly = false
// 작업용 PC에 화면 모듈이 있는 가짜 데몬을 붙인다. 화면은 ffmpeg의 시험 그림이고, 받은 입력은 기록만 한다.
const SCREEN_SIZE = { width: 1280, height: 800 }
/** Annex-B 흐름을 NAL 하나씩 자른다. 남은 꼬리는 다음에 이어 붙인다. */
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
        // 한 프레임이 NAL 하나여야 프레임마다 나눠 보낼 수 있다.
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
      if (!text.includes('"ack"')) console.log(`화면 입력 ${text}`)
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
/** 채널에서 @로 부를 수 있는 팀. */
let squads: TeamsSnapshot['teams'] = []
for (const m of members) {
  // 만들기의 답은 팀과 팀원 전체 목록이다.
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
      text: '시작',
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

/** 기다리는 항목이 있으면 답 필요, 일하면 진행 중이다. */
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

// 채널. 말을 올리면 맡은 Bot이 잠시 일한 뒤 스레드에 답한다.
const chan = emptyChannels()
const who = (id: string) => people.find((m) => m.id === made.get(id))!
const at = (name: string, worktreeId: string) => ({ hostId: ids[name]!, worktreeId })
const bump = () => void chan.revision++
/** Bot이 일하고 답하는 흉내. */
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
      text: `**확인**했어요. 받은 말: ${root.text}`,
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
  ['릴리스', 'seoha', ['taeo', 'harin']],
  ['잡담', 'taeo', ['minjae']],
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
  const first = postRoom(release!.id, '0.3.1 릴리스 노트 초안을 써 주세요.')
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
    text: '초안을 `docs/release-0.3.1.md`에 올렸어요.\n\n- 새 기능 3건\n- 고친 것 5건',
    at: Date.now(),
    targets: [],
    runId: run.id,
  })
  postRoom(chat!.id, '점심 뭐 먹지?')
  chan.runs.at(-1)!.state = 'running'
  bump()
}
/** 하린과의 DM 스레드가 연 세션(Fix flaky upload test)이 답을 기다린다. */
const dmAsk = () => {
  const roomId = `dm:${who('harin').id}`
  const threadId = postRoom(roomId, '업로드 시험이 가끔 실패해요. 고쳐 주세요.')
  const run = chan.runs.find((r) => r.messageId === threadId)!
  const ref = at('pc', 'upload')
  Object.assign(run, { state: 'waiting', ref, sessionId: 'upload' })
  chan.sessions.push({ ...ref, sessionId: 'upload', memberId: run.memberId, roomId, threadId, agent: 'codex' })
  bump()
}
/** 업무 절차를 골라야 하는 말을 채널이나 DM에 올린다. */
const flow = (roomId: string, text: string) => {
  const id = postRoom(roomId, text)
  const run = chan.runs.find((r) => r.messageId === id)!
  run.state = 'waiting'
  run.choices = [
    { id: 'wf-check', name: '배포 전 점검', updatedAt: Date.now(), approval: true, work: true },
    { id: 'wf-note', name: '점검 결과만 정리', updatedAt: Date.now(), approval: false },
  ]
  bump()
  return { run: run.id }
}

/** 사람 확인에서 멈추는 업무 절차를 만들어 돌린다. 실행기는 진짜 서버의 것이다. */
const approve = async () => {
  const owner = [...made.values()][0]
  const name = '배포 승인'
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
            step('n1', 'trigger.manual', '직접 시작'),
            step('n2', 'human.check', '배포 확인', { prompt: '0.3.1을 배포할까요?' }),
            step('n3', 'human.ask', '받을 곳 고르기', { prompt: '어디에 먼저 낼까요?', options: ['사내', '전체'] }),
            step('n4', 'action.notify', '폰으로 알리기', { text: '배포를 시작했어요' }),
            step('n5', 'action.notify', '멈춘 까닭 알리기', { text: '배포를 멈췄어요' }),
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
  if (!lastSpace) throw new Error('먼저 browse를 부른다')
  return lastSpace
}
const lentTab = () => {
  const page = server.browser.snapshot().pages.find((p) => p.remote)
  if (!page) throw new Error('먼저 폰에서 내 탭을 가져온다')
  return page.id
}
const browse = async () => {
  if (!chrome) throw new Error('chrome-headless-shell이 없다. npx playwright install chromium-headless-shell')
  const agents = server.browserAgents
  lastSpace = agents.create({ name: '주문 확인', me: 'release' }).id
  const run = agents.start(lastSpace)
  await agents.act(run.id, { open: site })
  await agents.act(run.id, { page: 'p1', action: { do: 'snapshot' } })
  run.end()
  return { space: lastSpace, site }
}

// 주소에서 받은 이름으로 고르므로 정해 둔 조작만 부르게 Map으로 둔다.
const actions = new Map<string, () => unknown>(
  Object.entries({
    code: () => call('POST', '/remote/code'),
    revoke: async () => {
      const list = await call<DeviceSummary[]>('GET', '/devices')
      for (const d of list) await call('DELETE', `/devices/${d.id}`)
      return { revoked: list.length }
    },
    devices: () => call('GET', '/devices'),
    // 관리 잠금을 시험할 PIN. 지우려면 nopin.
    pin: () => call('PUT', '/admin-lock/pin', { pin: '246810' }),
    nopin: () => call('DELETE', '/admin-lock/pin'),
    need: () =>
      publish((s) => (s.sessionId === 'release' ? { ...s, status: 'attention', lastMessage: 'push할까요?' } : s)),
    calm: () => publish((s) => (s.status === 'attention' ? { ...s, status: 'idle' } : s)),
    /** 릴리스 세션에 승인 두 개를 잇달아 올린다. */
    ask: () => {
      const n = talkOf('release').length
      push('release', approvalItem(`p${n}`, 'git push origin release', 'git push origin docs/release-0.3.1-result'))
      push('release', approvalItem(`q${n}`, 'rm -rf dist', 'rm -rf dist && pnpm build'))
      settle()
    },
    mute: () => ({ mute: (mute = !mute) }),
    /** 화면을 보기만 하게 하거나 되돌린다. 화면을 다시 열면 반영된다. */
    viewonly: () => ({ viewOnly: (viewOnly = !viewOnly) }),
    /** push가 거절되게 하거나 되돌린다. */
    pushfail: () => failPush(true),
    pushok: () => failPush(false),
    /** merge가 충돌로 멈춘 상태를 만든다. */
    conflict: () => makeConflict(),
    flow: () => flow(release!.id, '@태오 배포 전 점검을 해 주세요.'),
    dmask: dmAsk,
    dmflow: () => flow(`dm:${who('minjae').id}`, '배포 전 점검을 해 주세요.'),
    /** 폰에서 승인할 워크플로 실행을 하나 만든다. */
    approve,
    /** 에이전트가 브라우저 공간을 열고 시험용 쪽에서 일한다. */
    browse: () => browse(),
    /** 마지막 공간의 에이전트가 이어받기나 로그인을 부탁한다. */
    handoff: () => server.browserAgents.handoff(space(), '결제 화면의 본인 확인을 대신 해 주세요.'),
    login: () => server.browserAgents.login(space(), 'example.com'),
    /** 에이전트가 페이지를 남기고 끝낸다. */
    keep: () => server.browserAgents.keep(space()),
    /** 컴퓨터의 내 탭을 하나 연다. 폰에서는 관리 잠금(pin)을 풀어야 보인다. */
    mytab: () => ({ id: server.browser.openMine(site).id }),
    /** 폰이 쓰는 탭이 새 창을 열거나, 막은 새 창이 생긴다. */
    mypopup: () => chrome?.popup(lentTab(), `${site}next`),
    myblock: () => chrome?.block(lentTab(), 'https://ads.example/pop'),
    /** 시험용 SSH 서버가 연결을 끊거나 다른 호스트 키를 내민다. */
    ...ssh,
    /** 앱이 붙는 포트를 닫고 다시 연다. */
    cut: () => call('PATCH', '/remote', { enabled: false }),
    join: () => call('PATCH', '/remote', { enabled: true }),
  }),
)
createServer((req: IncomingMessage, res) => {
  const act = actions.get((req.url ?? '').slice(1))
  if (typeof act !== 'function') return void res.writeHead(404).end()
  // 조작이 바로 던져도 서버가 죽지 않게 약속 안에서 부른다.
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
// 앱이 붙는 앞단. 채널만 여기서 답하고, 채널 스킬 목록과 나머지는 실제 서버로 넘긴다.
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
      // 올리기를 거절한 서버는 답을 먼저 보내고 연결을 닫는다. 그 답은 그대로 두고 남은 본문을 버린다.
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
  if (!action.success) return json(400, { code: 'bad_request', message: '채널 입력을 확인해 주세요.' })
  try {
    if (action.data.kind === 'choose') {
      const run = chan.runs.find((r) => r.id === action.data.runId)
      if (!run?.choices) throw new ChannelError('이미 고른 업무 절차예요.')
      console.log(`절차 ${run.id} → ${action.data.workflowId} ${JSON.stringify(action.data.workspace ?? null)}`)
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
      // 서버는 출처가 자기 주소와 같은 연결만 받는다. 앞단의 주소를 안쪽 주소로 바꿔 넘긴다.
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
console.log(`앱 포트 ${APP_PORT}, 조작 포트 ${CONTROL_PORT}`)
