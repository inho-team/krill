import type { AgentSummary, BrowserSpaceView, Member, ServerMessage, VideoJob, WorkCard } from '@pitter/protocol'
import { DEFAULT_PERSONALITY } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { shortPath, workViews } from '../src/work/work-view.js'
import { WorkPane } from '../src/work/WorkPane.js'
import { fakeClient } from './fake-client.js'

const ref = { hostId: 'h', sessionId: 's' }
const card = (more: Partial<WorkCard> = {}): WorkCard => ({
  ...ref,
  state: 'working',
  files: [],
  fileCount: 0,
  ...more,
})
const session: AgentSummary = {
  ...ref,
  worktreeId: 'w',
  agent: 'claude',
  status: 'working',
  title: 'Build the page',
  lastMessage: 'On it',
  updatedAt: 1,
}
const job: VideoJob = {
  id: 'v',
  kind: 'render',
  episode: '/v/e.json',
  status: 'running',
  progress: { frame: 62, total: 100 },
  session: ref,
  createdAt: 1,
}
const space: BrowserSpaceView = {
  id: 'b',
  name: 'research',
  state: 'agent',
  running: true,
  session: ref,
  pages: [],
  last: { at: 1000, do: 'click', site: 'example.com' },
}
const files = [{ path: 'a.ts', added: 1, removed: 0 }]
const base = { agents: { h: [session] }, members: [], trees: {}, browserSpaces: [], videoJobs: [], disconnected: false }
const one = (over: object, c: WorkCard, now = 0) => workViews({ ...base, ...over }, [c], now)[0]!

const bot: Member = {
  id: 'm',
  name: 'Mina',
  color: '#4B76D1',
  role: '',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  session: { ...ref, worktreeId: 'w' },
  createdAt: 0,
}

test('겹치면 답할 일, 영상, 브라우저, 고친 파일, 말의 순서로 하나만 보인다', () => {
  const all = { browserSpaces: [space], videoJobs: [job] }
  expect(one(all, card({ state: 'attention', ask: 'git push', files })).body).toEqual({ kind: 'ask', text: 'git push' })
  expect(one(all, card({ files })).body.kind).toBe('video')
  expect(one({ browserSpaces: [space] }, card({ files })).body.kind).toBe('browser')
  expect(one({}, card({ files, fileCount: 3 })).body).toEqual({ kind: 'files', files, more: 2 })
  expect(one({}, card()).body).toEqual({ kind: 'text', text: 'On it' })
})

test('브라우저를 잠깐 쉬면 그대로 두고, 오래 쉬면 고친 파일을 보인다', () => {
  const idle = { browserSpaces: [{ ...space, running: false }] }
  expect(one(idle, card({ files }), 20_000).body.kind).toBe('browser')
  expect(one(idle, card({ files }), 40_000).body.kind).toBe('files')
})

test('브라우저에서 사람을 기다리면 확인 필요로 보이고 그 공간을 연다', () => {
  const v = one({ browserSpaces: [{ ...space, state: 'waiting' as const }] }, card())
  expect(v).toMatchObject({ state: 'attention', target: { kind: 'space', spaceId: 'b' } })
})

test('이어지지 않은 영상은 따로 보이고 끝난 영상은 보이지 않는다', () => {
  const { session: _, ...alone } = job
  const views = workViews({ ...base, videoJobs: [alone, { ...job, id: 'x', status: 'done' }] }, [card()], 0)
  expect(views.map((v) => v.key)).toEqual(['h\u0000s', 'video:v'])
})

test('Bot이면 Bot 이름과 맡은 일을, 서버가 끊기면 연결 끊김을 보인다', () => {
  expect(one({ members: [bot] }, card())).toMatchObject({ name: 'Mina', task: 'Build the page' })
  expect(one({ disconnected: true }, card()).state).toBe('unknown')
  expect(one({ disconnected: true }, card({ state: 'done' })).state).toBe('done')
})

test('경로는 워크트리 안의 경로로 줄인다', () => {
  expect(shortPath('/p/app/src/a.ts', '/p/app')).toBe('src/a.ts')
  expect(shortPath('C:\\p\\app\\src\\a.ts', 'C:\\p\\app')).toBe('src/a.ts')
  expect(shortPath('/other/place/a.ts', '/p/app')).toBe('place/a.ts')
  expect(shortPath('src/deep/er/a.ts', undefined)).toBe('src/deep/er/a.ts')
})

test('지금 쓰는 도구를 이름과 함께 보인다', () => {
  const worktree = { id: 'w', branch: 'b', isMain: true, displayName: 'b', terminals: [], rootPath: '/p/app' }
  const trees = { h: [{ id: 'r', name: 'app', worktrees: [worktree] }] }
  const tool = { name: 'Edit', target: '/p/app/src/a.ts' }
  expect(one({ trees }, card({ tool })).now).toBe('Edit src/a.ts')
  expect(one({}, card({ files })).now).toBe('On it')
})

async function open() {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.start()
  await act(() => new Promise((r) => setTimeout(r, 0)))
  const onVideo = vi.fn()
  const onChat = vi.fn()
  const view = render(
    <I18nProvider lang="en">
      <WorkPane store={store} owners={new Map()} onVideo={onVideo} onChat={onChat} />
    </I18nProvider>,
  )
  const emit = (m: ServerMessage) => act(() => fake.emit(m))
  const watches = () => fake.sent.flatMap((m) => (m.type === 'work.watch' ? [m.on] : []))
  return { fake, onChat, onVideo, emit, watches, close: view.unmount }
}

test('보는 동안만 서버에 켜 달라고 한다', async () => {
  const t = await open()
  expect(t.watches()).toEqual([true])
  t.close()
  expect(t.watches()).toEqual([true, false])
})

test('채널에서 시킨 세션도 Bot 이름으로 보인다', () => {
  const owners = new Map([[JSON.stringify(['h', 's']), 'm']])
  expect(one({ members: [{ ...bot, session: undefined }], owners }, card())).toMatchObject({
    name: 'Mina',
    member: { id: 'm' },
  })
})

test('카드를 거르고, 누르면 채팅과 영상을 연다', async () => {
  const t = await open()
  expect(screen.getByText('Loading')).toBeTruthy()
  t.emit({ v: 1, type: 'work.changed', cards: [] })
  expect(screen.getByText('No agents are working right now.')).toBeTruthy()
  t.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h',
    sessions: [session, { ...session, sessionId: 'q', title: 'Deploy', status: 'attention' }],
    available: [],
  })
  const status = { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: true }
  t.emit({ v: 1, type: 'video.changed', status, jobs: [job] })
  const cards = [card(), card({ sessionId: 'q', state: 'attention', ask: 'pnpm deploy' })]
  t.emit({ v: 1, type: 'work.changed', cards })
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('62')
  fireEvent.click(screen.getByRole('button', { name: 'Build the page: Open video' }))
  expect(t.onVideo).toHaveBeenCalledWith('v')
  fireEvent.click(screen.getByRole('button', { name: 'Needs you 1' }))
  const list = screen.getAllByRole('listitem')
  expect(list).toHaveLength(1)
  expect(within(list[0]!).getByText('pnpm deploy')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Deploy: Answer' }))
  expect(t.onChat).toHaveBeenCalledWith(expect.objectContaining({ hostId: 'h', sessionId: 'q' }))
})

test('확인이 필요한 터미널은 마지막 말을 표시하고 해당 터미널을 연다', async () => {
  const t = await open()
  t.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h',
    available: [],
    sessions: [{ ...session, terminalId: 's', status: 'attention' }],
  })
  t.emit({ v: 1, type: 'work.changed', cards: [card({ state: 'attention' })] })
  expect(screen.getByText('On it')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Build the page: Open terminal' }))
  expect(t.onChat).toHaveBeenCalledWith({ kind: 'terminal', hostId: 'h', sessionId: 's' })
})
