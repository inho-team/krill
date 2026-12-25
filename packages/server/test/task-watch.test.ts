import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  OrcaRpcError,
  SendOutcomeUnknown,
  SendRefused,
  type OpenAgent,
  type ReadEntry,
  type WaitResult,
} from '@pitter/orca-client'
import type { HostSummary } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { TaskStore } from '../src/tasks/task-store.js'
import { type SavedTask } from '../src/storage/records.js'
import { newsText } from '../src/tasks/task-text.js'
import { TaskWatch } from '../src/tasks/task-watch.js'
import { agent, cleanup } from './cli-fixture.js'

const KID = 'krill-1'
const done: WaitResult = { status: 'done', outcome: 'success', shared: false }
const saved = (over: Partial<SavedTask> = {}): SavedTask => ({
  id: 'tk_1',
  title: '제목',
  agent: 'codex',
  state: 'working',
  owner: { hostId: 'mac', sessionId: 'boss', chat: true },
  hostId: 'mini',
  worktreeId: 'r1::/m/krill',
  sessionId: KID,
  round: { requestId: 'q1', text: '첫 글', sent: true },
  input: '',
  told: null,
  news: null,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})
const said = (text: string): ReadEntry => ({ kind: 'message', role: 'assistant', text, shortened: false })
const asked = (text = '첫 글'): ReadEntry => ({ kind: 'message', role: 'user', text, shortened: false })

/** 맥의 boss가 맥미니의 krill-1에 맡긴 상황. 값을 바꾸고 sweep을 부른다. */
function setup(tasks: SavedTask[] = [saved()]) {
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-task-')))
  cleanup.push(() => store.close())
  const first = new TaskStore(store)
  for (const t of tasks) first.save(t)
  const kid = agent({ sessionId: KID, status: 'working', updatedAt: 1 })
  const boss = agent({ sessionId: 'boss', status: 'idle' })
  const w = {
    now: 1_000_000,
    hosts: [
      { id: 'mac', name: '맥', state: 'connected' },
      { id: 'mini', name: '미니', state: 'connected' },
    ] as HostSummary[],
    open: { mac: [boss], mini: [kid] } as Record<string, OpenAgent[]>,
    truncated: false,
    listFails: false,
    ready: true,
    /** 목록에는 없어도 orca에 직접 물으면 열려 있는 곳의 수. */
    places: 0 as number | Error,
    turn: done as WaitResult,
    entries: [asked(), said('아직')] as ReadEntry[],
    send: (async () => undefined) as (text: string) => Promise<unknown>,
  }
  const sent: { to: string; text: string; requestId: string }[] = []
  const asks: string[] = []
  const logs: string[] = []
  let reads = 0
  const build = () => {
    const list = new TaskStore(store, () => w.now)
    const watch = new TaskWatch({
      tasks: list,
      hosts: {
        summaries: () => w.hosts,
        connection: (id: string) => ({ id }) as never,
        openAgents: async (id: string) => {
          if (w.listFails) throw new Error('ws://secret')
          return { agents: w.open[id]!, truncated: w.truncated }
        },
      },
      watcher: Object.assign(new EventEmitter(), { find: () => undefined, ready: () => w.ready }),
      deps: {
        waitForAgent: async (_c, a) => {
          asks.push(a.requestId)
          return w.turn
        },
        agentLoad: async () => ({ working: null, asks: null, queued: null, background: null }),
        agentPlaces: async () => {
          if (w.places instanceof Error) throw w.places
          return w.places
        },
        readAgent: async () => {
          reads++
          return { kind: 'chat', entries: w.entries, limited: false }
        },
        sendToAgent: async (_c, a) => {
          sent.push({ to: a.id, text: a.text, requestId: a.requestId })
          await w.send(a.text)
          return { sessionId: a.id, delivery: 'queued' }
        },
      },
      now: () => w.now,
      sleep: async (ms) => void (w.now += ms),
      log: (l) => logs.push(l),
    })
    cleanup.push(() => watch.stop())
    return { list, watch }
  }
  let { list, watch } = build()
  const set = (over: Partial<OpenAgent>) => {
    kid.updatedAt++
    Object.assign(kid, over)
  }
  return {
    w,
    sent,
    asks,
    logs,
    kid,
    boss,
    set,
    reads: () => reads,
    get: (id = 'tk_1') => list.get(id)!,
    list: () => list,
    watch: () => watch,
    view: (id = 'tk_1') => watch.view(list.get(id)!),
    sweep: async (n = 1) => {
      for (let i = 0; i < n; i++) await watch.sweep()
    },
    /** 닫힌 것을 확인할 만큼 살핀다. */
    gone: async () => {
      await watch.sweep()
      w.now += 11_000
      await watch.sweep()
    },
    /** 답을 마치고 쉰다. */
    finish: (text: string, ask = '첫 글') => {
      set({ status: 'idle' })
      w.entries = [asked(ask), said(text)]
    },
    restart: () => {
      watch.stop()
      ;({ list, watch } = build())
    },
  }
}

const text = (state: SavedTask['state'], answer: string | null) =>
  newsText({ id: 'tk_1', title: '제목', state, host: '미니', worktreeId: 'r1::/m/krill', sessionId: KID, answer }).text

test.each([
  ['끝냄', 'done'],
  ['못 끝냄', 'not_done'],
  ['질문', 'question'],
] as const)('%s을 한 번만 알린다', async (mark, state) => {
  const t = setup()
  await t.sweep()
  expect(t.get().state).toBe('working')
  t.finish(`답\npitter: ${mark}`)
  await t.sweep(3)
  expect(t.get()).toMatchObject({ state, news: { how: 'sent' } })
  expect(t.sent).toEqual([{ to: 'boss', text: text(state, `답\npitter: ${mark}`), requestId: t.get().news!.requestId }])
})

test('표시가 없으면 30초 동안 쉬었을 때 알린다', async () => {
  const t = setup()
  t.finish('다 했다')
  await t.sweep()
  t.w.now += 29_000
  await t.sweep()
  expect(t.get().state).toBe('working')
  t.set({ status: 'working' })
  await t.sweep()
  t.finish('다 했다')
  await t.sweep()
  t.w.now += 29_000
  await t.sweep()
  expect(t.sent).toEqual([])
  t.w.now += 2_000
  await t.sweep(2)
  expect(t.get().state).toBe('stopped')
  expect(t.sent.map((s) => s.text)).toEqual([text('stopped', '다 했다')])
})

test('쉬는 동안 같은 대화를 되풀이해 읽지 않는다', async () => {
  const t = setup()
  t.finish('다 했다')
  await t.sweep(5)
  expect(t.reads()).toBe(1)
  t.w.now += 31_000
  await t.sweep(5)
  expect(t.reads()).toBe(2)
})

test.each<[string, WaitResult, ReadEntry[]]>([
  ['실패', { ...done, outcome: 'failure' } as WaitResult, [asked(), said('하다가')]],
  ['중지', { ...done, outcome: 'cancellation' } as WaitResult, [asked()]],
  ['거부', { status: 'refused', reason: 'rejected_before_turn' }, [asked()]],
  ['오류', done, [asked(), { kind: 'error', text: '로그인이 필요하다', shortened: false }]],
])('%s한 차례는 바로 알린다', async (_name, turn, entries) => {
  const t = setup()
  t.finish('')
  Object.assign(t.w, { turn, entries })
  await t.sweep(2)
  expect(t.get().state).toBe('failed')
  expect(t.sent).toHaveLength(1)
})

test('오류 글을 소식에 싣고, 표시가 있으면 표시가 이긴다', async () => {
  const t = setup()
  t.finish('')
  t.w.entries = [asked(), { kind: 'error', text: '로그인이 필요하다', shortened: false }]
  await t.sweep()
  expect(t.sent[0]!.text).toContain('로그인이 필요하다')
  const u = setup()
  u.finish('pitter: 끝냄')
  u.w.turn = { ...done, outcome: 'cancellation' } as WaitResult
  await u.sweep()
  expect(u.get().state).toBe('done')
})

test('실패를 알린 뒤 사용자가 이어 간 차례는 새로 판정한다', async () => {
  const t = setup()
  t.finish('하다가')
  t.w.turn = { ...done, outcome: 'cancellation' } as WaitResult
  await t.sweep()
  t.set({ status: 'working' })
  await t.sweep()
  expect(t.get().state).toBe('working')
  t.finish('다시 했다', '계속해')
  await t.sweep()
  expect(t.get().state).toBe('working')
  t.w.now += 31_000
  await t.sweep()
  expect(t.get().state).toBe('stopped')
})

test('연결이 끊기면 오래 지나도 바꾸지 않고 확인 못 함으로 보인다', async () => {
  const t = setup()
  t.w.hosts[1] = { ...t.w.hosts[1]!, state: 'disconnected' } as HostSummary
  t.w.open.mini = []
  for (let i = 0; i < 4; i++) {
    await t.sweep()
    t.w.now += 20_000
  }
  expect(t.view()).toMatchObject({ state: 'working', now: 'unknown' })
  expect(t.sent).toEqual([])
})

test('목록이 잘렸거나 읽지 못하면 닫혔다고 하지 않는다', async () => {
  const t = setup()
  t.w.open.mini = []
  t.w.truncated = true
  await t.sweep(3)
  t.w.truncated = false
  t.w.listFails = true
  await t.sweep(3)
  expect(t.view()).toMatchObject({ state: 'working', now: 'unknown' })
})

test('닫힌 것을 두 번 확인하면 알리고, 다시 열리면 하는 중으로 돌아간다', async () => {
  const t = setup()
  const open = t.w.open.mini!
  t.w.open.mini = []
  await t.sweep(3)
  t.w.now += 9_000
  await t.sweep()
  expect(t.get().state).toBe('working')
  t.w.now += 2_000
  await t.sweep(3)
  expect(t.get().state).toBe('closed')
  expect(t.sent).toHaveLength(1)
  t.w.open.mini = open
  await t.sweep()
  expect(t.get().state).toBe('working')
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(t.sent).toHaveLength(2)
})

test('보지 못한 사이에 끝내고 닫혔으면 끝냄으로 알린다', async () => {
  const t = setup()
  t.finish('pitter: 끝냄')
  t.w.open.mini = []
  await t.gone()
  expect(t.get().state).toBe('done')
})

test('이어서 맡긴 글의 차례가 오기 전에는 앞 답으로 정하지 않는다', async () => {
  const t = setup([saved({ round: { requestId: 'q2', text: '둘째', sent: true } })])
  t.finish('pitter: 끝냄')
  t.w.turn = { status: 'timed_out', stage: 'queued' }
  await t.sweep(3)
  expect(t.get().state).toBe('working')
  expect(t.asks).toContain('q2')
  t.finish('pitter: 못 끝냄', '둘째')
  t.w.turn = done
  await t.sweep()
  expect(t.get().state).toBe('not_done')
})

test('사용자가 맡은 채팅에서 직접 답해 이어지면 다음 결과도 알린다', async () => {
  const t = setup()
  t.finish('어느 쪽?\npitter: 질문')
  await t.sweep()
  t.set({ status: 'working' })
  await t.sweep()
  expect(t.get().state).toBe('working')
  t.finish('pitter: 끝냄', '왼쪽')
  await t.sweep(2)
  expect(t.sent.map((s) => s.text.split('\n')[2])).toEqual(['결과: 질문', '결과: 끝냄'])
})

test('사람을 기다리면 알리지 않고 지금 모습만 바뀐다', async () => {
  const t = setup()
  t.set({ status: 'attention' })
  await t.sweep()
  t.w.now += 60_000
  await t.sweep()
  expect(t.view()).toMatchObject({ state: 'working', now: 'attention' })
  expect(t.sent).toEqual([])
})

test('맡긴 채팅이 닫혀 있으면 보관했다가 다시 열릴 때 보낸다', async () => {
  const t = setup()
  t.w.open.mac = []
  t.finish('pitter: 끝냄')
  await t.sweep(3)
  expect(t.sent).toEqual([])
  expect(t.view().news).toMatchObject({ state: 'done', held: true })
  t.w.open.mac = [t.boss]
  await t.sweep(2)
  expect(t.sent).toHaveLength(1)
  expect(t.view().news).toMatchObject({ held: false })
})

test('소식의 결과를 모르면 30초 뒤 같은 요청 ID로 다시 보낸다', async () => {
  const t = setup()
  t.w.send = async () => {
    throw new SendOutcomeUnknown('agent.send', new Error('ws://secret'))
  }
  t.finish('비밀 답\npitter: 끝냄')
  await t.sweep(3)
  expect(t.sent).toHaveLength(1)
  t.w.now += 31_000
  t.w.send = async () => undefined
  await t.sweep(2)
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]).toEqual(t.sent[0])
  expect(t.logs.join('\n')).not.toMatch(/비밀|secret/)
})

test('보내다가 꺼져도 다시 켜면 같은 요청 ID로 보낸다', async () => {
  const t = setup()
  t.w.send = () => Promise.reject(new SendOutcomeUnknown('agent.send', new Error('x')))
  t.finish('pitter: 끝냄')
  await t.sweep()
  t.restart()
  t.w.send = async () => undefined
  await t.sweep(2)
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]).toEqual(t.sent[0])
})

test('꺼진 사이에 끝난 일을 켤 때 알리고, 이미 알린 차례는 다시 알리지 않는다', async () => {
  const t = setup()
  await t.sweep()
  t.finish('무엇을?\npitter: 질문')
  t.restart()
  await t.sweep(2)
  expect(t.sent).toHaveLength(1)
  t.restart()
  await t.sweep(2)
  t.w.now += 60_000
  await t.sweep(2)
  expect(t.sent).toHaveLength(1)
  expect(t.get().state).toBe('question')
})

test('기다리는 명령이 받으면 채팅으로 보내지 않는다', async () => {
  const t = setup()
  const waiting = t.watch().wait('tk_1', 5000)
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(await waiting).toMatchObject({ timedOut: false, task: { state: 'done', news: { held: false } } })
  await t.sweep(3)
  expect(t.sent).toEqual([])
  expect(await t.watch().wait('tk_1', 5000)).toMatchObject({ timedOut: false, task: { state: 'done' } })
})

test('나눠 묻는 틈 5초 동안에는 채팅으로 보내지 않는다', async () => {
  const t = setup()
  expect(await t.watch().wait('tk_1', 5)).toMatchObject({ timedOut: true })
  t.finish('pitter: 끝냄')
  await t.sweep(2)
  expect(t.sent).toEqual([])
  t.w.now += 5_001
  await t.sweep()
  expect(t.sent).toHaveLength(1)
})

test('끊긴 대기는 받지 않은 것으로 두고 채팅으로 보낸다', async () => {
  const t = setup()
  const gone = new AbortController()
  const waiting = t.watch().wait('tk_1', 5000, gone.signal)
  gone.abort()
  await waiting
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(t.sent).toHaveLength(1)
})

test('맡긴 쪽이 터미널이면 보내지 않고 전하지 못했다고 보인다', async () => {
  const t = setup([saved({ owner: { hostId: 'mac', sessionId: 'boss', chat: false } })])
  t.finish('pitter: 끝냄')
  await t.sweep(2)
  expect(t.sent).toEqual([])
  expect(t.view().news).toMatchObject({ held: true })
})

test('그만 기다리는 일은 살피지도 보내지도 않는다', async () => {
  const t = setup()
  t.w.open.mac = []
  t.finish('pitter: 질문')
  await t.sweep()
  t.list().update('tk_1', { state: 'dropped' })
  t.w.open.mac = [t.boss]
  await t.sweep(2)
  expect(t.sent).toEqual([])
})

test('판정하는 사이에 이어서 맡기거나 그만두면 앞 판정을 버린다', async () => {
  const t = setup()
  t.finish('pitter: 끝냄')
  const read = t.w.entries
  Object.defineProperty(t.w, 'entries', {
    get: () => {
      t.list().update('tk_1', { round: { requestId: 'q2', text: '둘째', sent: false } })
      return read
    },
  })
  await t.sweep()
  expect(t.get()).toMatchObject({ state: 'working', news: null })
})

test('한 작업의 오류가 다른 작업을 막지 않는다', async () => {
  const t = setup([saved(), saved({ id: 'tk_2', sessionId: 'krill-2' })])
  t.w.open.mini!.push(agent({ sessionId: 'krill-2', status: 'idle' }))
  t.finish('pitter: 끝냄')
  let n = 0
  const turn = t.w.turn
  Object.defineProperty(t.w, 'turn', {
    get: () => {
      if (!n++) throw new OrcaRpcError('agent.wait', 'x', '비밀')
      return turn
    },
  })
  await t.sweep()
  expect([t.get().state, t.get('tk_2').state].sort()).toEqual(['done', 'working'])
  expect(t.logs.join('\n')).not.toContain('비밀')
})

test('새 소식이 생기면 전하지 못한 앞 소식 대신 마지막 것만 보낸다', async () => {
  const t = setup()
  t.w.open.mac = []
  t.finish('pitter: 질문')
  await t.sweep()
  t.set({ status: 'working' })
  await t.sweep()
  t.finish('pitter: 끝냄', '왼쪽')
  await t.sweep()
  t.w.open.mac = [t.boss]
  await t.sweep(2)
  expect(t.sent.map((s) => s.text.split('\n')[2])).toEqual(['결과: 끝냄'])
})

test.each([
  ['receipt_unavailable', false],
  ['admission_unknown', false],
  ['admission_unknown', true],
  ['host_stopped', true],
  ['unread', true],
])('이어서 맡긴 글이 접수됐는지 모르면(%s) 앞 답으로 정하지 않는다', async (reason, sent) => {
  const t = setup([saved({ round: { requestId: 'q2', text: '둘째', sent } })])
  t.finish('pitter: 끝냄')
  t.w.turn = { status: 'unproven', reason }
  await t.sweep(2)
  t.w.now += 31_000
  await t.sweep(2)
  expect(t.get().state).toBe('working')
  expect(t.sent).toEqual([])
  t.finish('pitter: 못 끝냄', '둘째')
  t.w.turn = done
  await t.sweep()
  expect(t.get().state).toBe('not_done')
})

test('보낸 글의 기록이 사라졌으면 지금 답으로 정한다', async () => {
  const t = setup()
  t.finish('pitter: 끝냄')
  t.w.turn = { status: 'unproven', reason: 'receipt_unavailable' }
  await t.sweep()
  expect(t.get().state).toBe('done')
})

test('거부된 소식은 새 요청 ID로 간격을 늘려 다시 보낸다', async () => {
  const t = setup()
  t.w.send = async () => {
    throw new SendRefused('agent.send', 'agent_session_busy', '지금은 안 된다')
  }
  t.finish('pitter: 끝냄')
  await t.sweep()
  t.w.now += 31_000
  await t.sweep()
  expect(t.sent).toHaveLength(2)
  expect(t.sent[1]!.requestId).not.toBe(t.sent[0]!.requestId)
  t.w.now += 31_000
  await t.sweep()
  expect(t.sent).toHaveLength(2)
  t.w.now += 30_000
  t.w.send = async () => undefined
  await t.sweep(2)
  expect(t.sent).toHaveLength(3)
  expect(t.get().news!.how).toBe('sent')
})

test.each<[string, (w: ReturnType<typeof setup>['w']) => void]>([
  ['상태 목록을 아직 받지 못했으면', (w) => (w.ready = false)],
  ['직접 물었을 때 열려 있으면', (w) => (w.places = 1)],
  ['직접 묻지 못하면', (w) => (w.places = new Error('x'))],
])('%s 목록에 없어도 닫혔다고 하지 않는다', async (_name, change) => {
  const t = setup()
  t.w.open.mini = []
  change(t.w)
  await t.gone()
  await t.gone()
  expect(t.view()).toMatchObject({ state: 'working', now: 'unknown' })
  expect(t.sent).toEqual([])
})

test('이미 알린 차례는 채팅을 닫아도 또 알리지 않고, 그 뒤의 차례는 알린다', async () => {
  const t = setup()
  t.finish('어느 쪽?\npitter: 질문')
  await t.sweep()
  const open = t.w.open.mini!
  t.w.open.mini = []
  await t.gone()
  const reads = t.reads()
  await t.sweep(3)
  expect(t.reads()).toBe(reads)
  expect(t.get().state).toBe('question')
  expect(t.sent).toHaveLength(1)
  t.w.open.mini = open
  t.set({ status: 'working' })
  t.w.entries = [asked('왼쪽')]
  await t.sweep()
  t.w.open.mini = []
  await t.gone()
  expect(t.get().state).toBe('closed')
  expect(t.sent).toHaveLength(2)
})

test('첫 글을 다른 ID로 다시 보냈으면 그 ID로 기다린다', async () => {
  const t = setup([saved({ round: { requestId: 'q1', sendId: 's2', text: '첫 글', sent: true } })])
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(t.asks).toEqual(['s2'])
})

/** 정지를 보내면 맡은 채팅이 after의 모습이 된다. */
const halting = (t: ReturnType<typeof setup>, after: () => void = () => t.set({ status: 'idle' })) => {
  const cancels: number[] = []
  const halt = (ms = 3000) =>
    t.watch().halt(
      'tk_1',
      async () => {
        cancels.push(t.w.now)
        after()
      },
      ms,
    )
  return { cancels, halt }
}
const cancelled: WaitResult = { status: 'done', outcome: 'cancellation', shared: false }
const running: WaitResult = { status: 'timed_out', stage: 'turn_running' }

test('멈춤: 정지를 보내고 쉬는 것을 보면 멈춤으로 두고, 실패 소식을 만들지 않는다', async () => {
  const t = setup()
  t.w.turn = cancelled
  const h = halting(t)
  expect(await h.halt()).toEqual({ outcome: 'halted', queued: false })
  expect(h.cancels).toHaveLength(1)
  expect(t.get()).toMatchObject({ state: 'halted', news: null })
  await t.sweep(2)
  expect(t.sent).toEqual([])
  expect(t.view().now).toBe('ok')
})

test('멈춤: 바로 멈춰 목록에서 빠진 채팅도 열린 곳이 없으면 멈춘 것이다', async () => {
  const t = setup()
  t.w.turn = { status: 'unproven', reason: 'unattributed' }
  const h = halting(t, () => void (t.w.open.mini = []))
  expect(await h.halt()).toEqual({ outcome: 'halted', queued: false })
  expect(t.get().state).toBe('halted')
  await t.gone()
  expect(t.sent).toEqual([])
})

test('멈춤: 상태가 남아도 마지막 글의 차례가 끝났으면 멈춘 것이다', async () => {
  const t = setup()
  t.w.turn = running
  const h = halting(t, () => {
    t.set({ status: 'attention' })
    t.w.turn = cancelled
  })
  expect((await h.halt()).outcome).toBe('halted')
})

test('멈춤: 대기로 남은 글을 알린다', async () => {
  const t = setup()
  t.w.turn = { status: 'timed_out', stage: 'queued' }
  expect(await halting(t).halt()).toEqual({ outcome: 'halted', queued: true })
})

test('멈춤: 확인하지 못하면 그대로 두고, 그 뒤에는 평소처럼 정한다', async () => {
  const t = setup()
  t.w.turn = running
  const h = halting(t, () => undefined)
  expect(await h.halt(0)).toEqual({ outcome: 'unconfirmed', queued: false })
  expect(t.get().state).toBe('working')
  t.w.turn = done
  t.finish('pitter: 끝냄')
  await t.sweep()
  expect(t.get().state).toBe('done')
})

test('멈춤: 이미 쉬는 채팅은 정지를 보내지 않고, 방금 끝낸 결과를 덮지 않는다', async () => {
  const t = setup()
  t.finish('pitter: 끝냄')
  const h = halting(t)
  expect(await h.halt()).toEqual({ outcome: 'settled', queued: false })
  expect(h.cancels).toEqual([])
  expect(t.get().state).toBe('done')

  const u = setup()
  u.finish('아직 표시가 없다')
  const k = halting(u)
  expect(await k.halt()).toEqual({ outcome: 'idle', queued: false })
  expect([k.cancels, u.get().state]).toEqual([[], 'halted'])
})

test('멈춤: 기기에 물어보지 못하면 정지를 보내지 않는다', async () => {
  const t = setup()
  t.w.hosts[1]!.state = 'disconnected'
  const h = halting(t)
  await expect(h.halt()).rejects.toMatchObject({ status: 502 })
  expect(h.cancels).toEqual([])
})

test('멈춤: 기다리던 명령이 멈춤을 받고, 전하지 못한 소식은 받은 것으로 둔다', async () => {
  const t = setup([
    saved({ news: { requestId: 'n', state: 'question', text: 'x', answer: null, cut: false, how: 'held' } }),
  ])
  t.w.turn = cancelled
  const waiting = t.watch().wait('tk_1', 5000)
  await halting(t).halt()
  expect(await waiting).toMatchObject({ timedOut: false, task: { state: 'halted' } })
  expect(t.get().news!.how).toBe('taken')
})

test('멈추는 동안 감시가 그 차례를 실패로 정하지 않는다', async () => {
  const t = setup()
  t.w.turn = cancelled
  let swept: Promise<void> | undefined
  const h = halting(t, () => {
    t.set({ status: 'idle' })
    swept = t.sweep()
  })
  expect((await h.halt()).outcome).toBe('halted')
  await swept
  expect(t.get()).toMatchObject({ state: 'halted', news: null })
})
