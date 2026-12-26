import { OrcaRpcError } from '@pitter/orca-client'
import { expect, test } from 'vitest'
import { BrowserSessions } from '../src/browser/browser-sessions.js'

const unknown = () => new OrcaRpcError('agent.show', 'agent_unknown', 'no such agent')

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
    sessions.tell({ id: 'sp_a-1', name: 'Sign up\ntest', why: 'handoff', ...s })
  return { sessions, sent, logs, chats, asked, tell, changed: () => changed, pass: (ms: number) => (now += ms) }
}
const tick = () => new Promise((r) => setTimeout(r, 0))

test('shows the session that made it by its ID in the list, and asks only once', async () => {
  const { sessions, asked, changed } = rig()
  expect(sessions.of('s1')).toBeUndefined()
  expect(sessions.of('s1')).toBeUndefined()
  await tick()
  expect(changed()).toBe(1)
  expect(sessions.of('s1')).toEqual({ hostId: 'mac', sessionId: 'root-s1' })
  expect(asked).toEqual(['s1'])
  expect(sessions.of(undefined)).toBeUndefined()
})

test('asks again a little later when asking failed', async () => {
  let fail = true
  const { sessions, asked, pass, logs } = rig(async (me) => {
    if (fail) throw new Error('secret address 10.0.0.1')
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

test('tells the chat that made it only the space name and id', async () => {
  const { sent, tell } = rig()
  await tell({ me: 's1', ticket: 'PIT-1' })
  expect(sent).toHaveLength(1)
  expect(sent[0]!.to).toBe('mac/root-s1')
  expect(sent[0]!.text).toMatch(/^\[pitter\] .*"Sign up test"/)
  expect(sent[0]!.text).toContain('pitter browser wait sp_a-1')
})

test('when the session is unknown, tells the chat assigned to the ticket, and sends nothing if there is none', async () => {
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

test('does not send to the assignee when the session is known but is not a chat, or could not be checked', async () => {
  const a = rig()
  await a.tell({ me: 'terminal', ticket: 'PIT-1' })
  expect(a.sent).toEqual([])
  const b = rig(async () => {
    throw new Error('disconnected')
  })
  await b.tell({ me: 's1', ticket: 'PIT-1' })
  expect(b.sent).toEqual([])
})
