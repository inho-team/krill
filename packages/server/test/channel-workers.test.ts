import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ReadEntry } from '@pitter/orca-client'
import { DEFAULT_PERSONALITY, type ChannelSnapshot, type CliTaskState, type Member } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { BotHomes } from '../src/channels/bot-home.js'
import { answerTo } from '../src/channels/bot-turn.js'
import { ChannelService } from '../src/channels/channels.js'
import type { SavedTask } from '../src/storage/records.js'

const services: ChannelService[] = []
afterEach(() => {
  for (const s of services.splice(0)) s.close()
})
const bot = {
  id: 'b1',
  name: 'Robin',
  role: 'Developer',
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
} as never as Member
const ref = { hostId: 'mini', worktreeId: 'r::/p/app' }

/** One bot chat. Each message has a fixed answer, and the test injects worker reports. */
function setup(reply: (text: string) => string, saved?: { data: unknown; tasks: SavedTask[]; log: ReadEntry[] }) {
  const log = saved?.log ?? []
  const tasks = saved?.tasks ?? []
  const disk = { data: saved?.data }
  const opened: { worktreeId: string; permissionMode?: string | undefined }[] = []
  const requests: string[] = []
  const say = (role: 'user' | 'assistant', text: string) => log.push({ kind: 'message', role, text, shortened: false })
  const turn = (requestId: string, text: string) => {
    requests.push(requestId)
    say('user', text)
    say('assistant', reply(text))
  }
  const workflows = Object.assign(new EventEmitter(), { list: () => [] })
  const service = new ChannelService({
    teams: () => [],
    members: () => [bot],
    runner: {} as never,
    workflows: workflows as never,
    store: {
      getSetting: (_k: string, f: unknown) => structuredClone(disk.data ?? f),
      setSetting: (_k: string, v: unknown) => void (disk.data = structuredClone(v)),
    } as never,
    hosts: { connection: () => ({}) } as never,
    deps: {
      createEmptyAgentSession: async (_c: unknown, a: (typeof opened)[number]) => void opened.push(a),
      sendToAgent: async (_c: unknown, a: { id: string; text: string; requestId: string }) => {
        turn(a.requestId, a.text)
        return { sessionId: a.id, delivery: 'submitted' }
      },
      waitForAgent: async () => ({ status: 'done', outcome: 'success', shared: false }),
      readAgent: async () => ({ kind: 'chat', limited: false, entries: log }),
      stopAgent: async () => undefined,
    } as never,
    allowed: (host) => host !== 'blocked',
    homes: { open: async () => ({ hostId: 'mac', worktreeId: 'home' }), reach: async () => undefined },
    tasks: () => tasks,
    asks: (t) => t.title === 'asking task',
  })
  services.push(service)
  const now = () => service.snapshot() as ChannelSnapshot
  const task = (title = 'fix') => {
    const t = {
      id: 'tk_' + randomUUID(),
      title,
      agent: 'claude',
      state: 'working',
      owner: { hostId: 'mac', sessionId: now().sessions.at(-1)!.sessionId, chat: true },
      ...ref,
      sessionId: 'worker',
      news: null,
    } as never as SavedTask
    tasks.push(t)
    return t
  }
  const news = (t: SavedTask, state: CliTaskState, text = '') => {
    const requestId = randomUUID()
    const said = `[pitter] Report on a task.\n작업: ${t.id} ${t.title}\n${text}`
    turn(requestId, said)
    t.state = state
    t.news = { requestId, state, text: said, answer: null, cut: false, how: 'sent' }
  }
  const post = (text: string, dmRef: typeof ref | null = ref, threadId?: string) => {
    const id = randomUUID()
    service.act({
      kind: 'post',
      id,
      roomId: 'dm:b1',
      text,
      ...(dmRef ? { dmRef } : {}),
      ...(threadId ? { threadId } : {}),
    })
    return id
  }
  const answers = () => now().messages.flatMap((m) => (m.author ? [m.text] : []))
  return { service, now, task, news, post, answers, opened, log, tasks, disk, requests }
}
/** A bot that hands out work on the first message. */
const lead = (make: () => void) => (text: string) => {
  if (text.includes('Report on a task')) return text.includes('again') ? 'Handed back.' : 'Checked.'
  // Earlier messages come along as context. The current request is the last line.
  if (text.split('\n').at(-1) === 'please fix it') {
    make()
    return 'Handed out.'
  }
  return 'chat answer'
}

test('a bot hands out work from its folder and posts a checked answer when the worker finishes', async () => {
  const t = setup(lead(() => t.task()))
  t.post('please fix it')
  await vi.waitFor(() => expect(t.now().runs[0]?.phase).toBe('worker'))
  expect(t.opened).toMatchObject([{ worktreeId: 'home' }])
  expect(t.log[0]).toMatchObject({ text: expect.stringContaining(ref.worktreeId) })
  expect(t.now().runs[0]).toMatchObject({ state: 'running', workers: [{ title: 'fix', state: 'working' }] })
  t.news(t.tasks[0]!, 'done')
  await vi.waitFor(() => expect(t.now().runs[0]?.state).toBe('done'), 3000)
  expect(t.now().runs[0]?.phase).toBeUndefined()
  expect(t.now().runs[0]?.workers).toMatchObject([{ state: 'done' }])
  expect(t.answers()).toEqual(['Handed out.', 'Checked.'])
})

test('hands a poor result back to the same worker and waits for the next one', async () => {
  const t = setup(lead(() => t.task()))
  t.post('please fix it')
  await vi.waitFor(() => expect(t.now().runs[0]?.phase).toBe('worker'))
  const [work] = t.tasks
  t.news(work!, 'done', 'again')
  // The bot read the report and handed the work back.
  work!.state = 'working'
  await vi.waitFor(() => expect(t.answers()).toHaveLength(2), 3000)
  expect(t.now().runs[0]?.state).toBe('running')
  t.news(work!, 'done')
  await vi.waitFor(() => expect(t.now().runs[0]?.state).toBe('done'), 3000)
  expect(t.answers()).toEqual(['Handed out.', 'Handed back.', 'Checked.'])
})

test('accepts messages in the thread while waiting, and the new request takes over the workers', async () => {
  const t = setup(lead(() => t.task()))
  const thread = t.post('please fix it')
  await vi.waitFor(() => expect(t.now().runs[0]?.phase).toBe('worker'))
  t.post('how is it going', ref, thread)
  await vi.waitFor(() => expect(t.answers()).toContain('chat answer'), 3000)
  await vi.waitFor(() => expect(t.now().runs.map((r) => r.state)).toEqual(['done', 'running']), 3000)
  expect(t.opened).toHaveLength(1)
  t.news(t.tasks[0]!, 'done')
  await vi.waitFor(() => expect(t.now().runs.map((r) => r.state)).toEqual(['done', 'done']), 3000)
  expect(t.answers().filter((a) => a === 'Checked.')).toHaveLength(1)
})

test('shows a worker that needs a person and keeps waiting after a server restart', async () => {
  const t = setup(lead(() => t.task('asking task')))
  t.post('please fix it')
  await vi.waitFor(() => expect(t.now().runs[0]).toMatchObject({ state: 'waiting', workers: [{ asks: true }] }))
  t.service.close()
  const next = setup(
    lead(() => undefined),
    { data: t.disk.data, tasks: t.tasks, log: t.log },
  )
  next.news(t.tasks[0]!, 'done')
  await vi.waitFor(() => expect(next.now().runs[0]?.state).toBe('done'), 3000)
  expect(next.answers()).toEqual(['Handed out.', 'Checked.'])
})

test('a chat without a worktree also runs in the bot folder and always asks', async () => {
  const t = setup(() => 'answer')
  t.service.act({ kind: 'profile', memberId: 'b1', effort: '', limit: 3, access: 'auto' })
  t.post('question', null)
  t.post('question')
  await vi.waitFor(() => expect(t.now().runs.map((r) => r.state)).toEqual(['done', 'done']))
  expect(t.opened).toMatchObject([
    { worktreeId: 'home', permissionMode: 'ask' },
    { worktreeId: 'home', permissionMode: 'auto' },
  ])
})

test("passes the bot's permission only to workers in the linked worktree and never runs workers in the bot folder", async () => {
  const t = setup(() => 'answer')
  t.service.act({ kind: 'profile', memberId: 'b1', effort: '', limit: 3, access: 'auto' })
  t.post('question')
  await vi.waitFor(() => expect(t.now().runs[0]?.state).toBe('done'))
  const owner = { hostId: 'mac', sessionId: t.now().sessions[0]!.sessionId }
  expect(t.service.worker(owner, ref, 'claude')).toBe('auto')
  expect(t.service.worker(owner, { ...ref, worktreeId: 'other' }, 'claude')).toBeUndefined()
  expect(t.service.worker({ hostId: 'mac', sessionId: 'user' }, ref, 'claude')).toBeUndefined()
  expect(() => t.service.worker(owner, { hostId: 'mac', worktreeId: 'home' }, 'claude')).toThrow('bot folder')
  expect(() => t.service.worker(owner, { hostId: 'blocked', worktreeId: 'x' }, 'claude')).toThrow('usage settings')
})

test("reads an answer only from its request's turn", () => {
  const m = (role: 'user' | 'assistant', text: string): ReadEntry => ({ kind: 'message', role, text, shortened: false })
  const log = [
    m('user', 'one'),
    m('assistant', 'answer 1'),
    m('user', 'two'),
    m('user', 'three'),
    m('assistant', 'answer 2'),
  ]
  expect(['one', 'two', 'three', 'four'].map((x) => answerTo(log, x)?.answer)).toEqual([
    'answer 1',
    'answer 2',
    'answer 2',
    undefined,
  ])
})

test('creates the bot folder and keeps its memory and edited settings', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-bots-'))
  const host = { id: 'mac', isLocal: true, state: 'connected' }
  const worktrees = [
    { id: 'r::app', path: dir },
    { id: 'r::gone', path: join(dir, 'gone') },
  ]
  const hosts = { connection: () => ({}), summaries: () => [host], worktrees: async () => ({ worktrees }) } as never
  const homes = new BotHomes({ dir, hosts, deps: { botFolder: async (_c, path) => 'r::' + path } })
  const place = { hostId: 'mac', worktreeId: 'r::' + join(dir, 'b1') }
  expect(await homes.open(bot)).toEqual(place)
  const memory = join(dir, 'b1', 'MEMORY.md')
  writeFileSync(memory, 'The user likes short answers')
  // Open only worktrees on this computer.
  await homes.open(
    bot,
    ['r::app', 'r::gone'].map((worktreeId) => ({ hostId: 'mac', worktreeId })),
  )
  await homes.reach(bot, [{ hostId: 'mini', worktreeId: 'r::app' }])
  const local = JSON.parse(readFileSync(join(dir, 'b1', '.claude', 'settings.local.json'), 'utf8'))
  expect(local.permissions.additionalDirectories).toEqual([dir])
  expect(local.permissions.allow).toContain(`Bash(git -C ${dir} diff)`)
  expect(local.permissions.allow.join()).not.toMatch(/[*]/)
  expect(readFileSync(memory, 'utf8')).toBe('The user likes short answers')
  await expect(homes.open({ id: '../x', name: 'x' })).rejects.toThrow()
  host.state = 'disconnected'
  expect(await homes.open(bot)).toBeUndefined()
})
