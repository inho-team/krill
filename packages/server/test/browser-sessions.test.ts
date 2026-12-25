import { OrcaRpcError } from '@pitter/orca-client'
import { expect, test } from 'vitest'
import { BrowserSessions } from '../src/browser/browser-sessions.js'

const unknown = () => new OrcaRpcError('agent.show', 'agent_unknown', '없는 에이전트')

function rig(root: (me: string) => Promise<string> = async (me) => `root-${me}`) {
  const sent: { to: string; text: string }[] = []
  const logs: string[] = []
  const chats = new Set(['mac/root-s1', 'mini/dev'])
  const asked: string[] = []
  let changed = 0
  let now = 0
  const sessions = new BrowserSessions({
    local: () => 'mac',
    root: (_host, me) => (asked.push(me), root(me)),
    isChat: (h, s) => chats.has(`${h}/${s}`),
    assignee: (ticket) => (ticket === 'PIT-1' ? { hostId: 'mini', sessionId: 'dev' } : undefined),
    send: async (hostId, sessionId, text) => void sent.push({ to: `${hostId}/${sessionId}`, text }),
    changed: () => void changed++,
    now: () => now,
    log: (l) => void logs.push(l),
  })
  const tell = (s: { me?: string; ticket?: string }) =>
    sessions.tell({ id: 'sp_a-1', name: '가입\n시험', why: 'handoff', ...s })
  return { sessions, sent, logs, chats, asked, tell, changed: () => changed, pass: (ms: number) => (now += ms) }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

test('만든 세션을 목록의 ID로 바꿔 보이고, 한 번만 묻는다', async () => {
  const { sessions, asked, changed } = rig()
  expect(sessions.of('s1')).toBeUndefined()
  expect(sessions.of('s1')).toBeUndefined()
  await tick()
  expect(changed()).toBe(1)
  expect(sessions.of('s1')).toEqual({ hostId: 'mac', sessionId: 'root-s1' })
  expect(asked).toEqual(['s1'])
  expect(sessions.of(undefined)).toBeUndefined()
})

test('묻지 못했으면 잠시 뒤 다시 묻는다', async () => {
  let fail = true
  const { sessions, asked, pass, logs } = rig(async (me) => {
    if (fail) throw new Error('비밀 주소 10.0.0.1')
    return me
  })
  sessions.of('s1')
  await tick()
  sessions.of('s1')
  expect(asked).toHaveLength(1)
  expect(logs.join()).not.toContain('10.0.0.1')
  fail = false
  pass(31_000)
  sessions.of('s1')
  await tick()
  expect(sessions.of('s1')?.sessionId).toBe('s1')
})

test('만든 채팅에 공간 이름과 id만 알린다', async () => {
  const { sent, tell } = rig()
  await tell({ me: 's1', ticket: 'PIT-1' })
  expect(sent).toHaveLength(1)
  expect(sent[0]!.to).toBe('mac/root-s1')
  expect(sent[0]!.text).toMatch(/^\[pitter\] .*"가입 시험"/)
  expect(sent[0]!.text).toContain('pitter browser wait sp_a-1')
})

test('세션을 모르면 티켓 담당의 채팅에 알리고, 그것도 없으면 보내지 않는다', async () => {
  const { sent, tell } = rig(async () => {
    throw unknown()
  })
  await tell({ ticket: 'PIT-1' })
  await tell({ me: 'x', ticket: 'PIT-1' })
  expect(sent.map((s) => s.to)).toEqual(['mini/dev', 'mini/dev'])
  await tell({ ticket: 'PIT-2' })
  await tell({})
  expect(sent).toHaveLength(2)
})

test('세션을 알지만 채팅이 아니거나, 확인하지 못했으면 담당에게 보내지 않는다', async () => {
  const a = rig()
  await a.tell({ me: 'terminal', ticket: 'PIT-1' })
  expect(a.sent).toEqual([])
  const b = rig(async () => {
    throw new Error('끊김')
  })
  await b.tell({ me: 's1', ticket: 'PIT-1' })
  expect(b.sent).toEqual([])
})
