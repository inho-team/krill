import { expect, test } from 'vitest'
import { fileReference } from '../src/agent-files.js'
import { parseQueue, publicQueue } from '../src/agent-queue.js'

const parse = (frame: Record<string, unknown>) => parseQueue('agentSession.subscribe', 's1', frame)
const card = (over: Record<string, unknown> = {}, text = '안녕') => ({
  messageId: 'm1',
  position: 1,
  state: 'waiting',
  body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
  ...over,
})

test('칸이 없으면 바뀌지 않은 것이고, null과 빈 배열은 빈 대기열이다', () => {
  expect(parse({})).toBeUndefined()
  expect(parse({ queuedMessages: null })).toEqual({ cards: [], paused: false })
  expect(parse({ queuedMessages: [], queuePause: { reason: 'stopped' } })).toEqual({ cards: [], paused: true })
})

test('보낸 순서로 놓고, 저절로 보내지 않는 카드는 held다', () => {
  const q = parse({
    queuedMessages: [
      card({ messageId: 'b', position: 2, paused: true, pausedReason: 'send_failed', state: 'returned' }),
      card({ messageId: 'a' }),
    ],
  })!
  expect(q.cards.map((c) => [c.id, c.held, c.state])).toEqual([
    ['a', false, 'waiting'],
    ['b', true, 'returned'],
  ])
  expect(q.cards[0]!.version).toMatch(/^[0-9a-f]{64}$/)
})

test('첨부 참조는 이름으로 보이고, 화면에는 경로를 보내지 않는다', () => {
  const tail = `\n\n${fileReference('/o/agent-session-attachments/s/a.pdf')}`
  const q = parse({ queuedMessages: [card({}, `봐 줘${tail}`)] })!
  expect(q.cards[0]).toMatchObject({ text: '봐 줘', files: ['a.pdf'], tail })
  expect(JSON.stringify(publicQueue(q))).not.toContain('/o/')
})

test('명령과 모르는 블록은 고칠 수 없다', () => {
  const body = card().body
  const editable = (b: object) => parse({ queuedMessages: [card({ body: { ...body, ...b } })] })!.cards[0]!.editable
  expect(editable({})).toBe(true)
  expect(editable({ command: 'compact' })).toBe(false)
  expect(editable({ blocks: [{ type: 'x' }] })).toBe(false)
})

test('모르는 모양은 메서드 이름을 담은 오류다', () => {
  expect(() => parse({ queuedMessages: 'x' })).toThrow(/agentSession\.subscribe/)
  expect(() => parse({ queuedMessages: [{}] })).toThrow(/agentSession\.subscribe/)
  expect(() => parse({ queuedMessages: [card({ state: 'later' })] })).toThrow(/agentSession\.subscribe/)
})

test('전송 조건은 글자 대신 기기가 보낸 명령, 자동 실행과 대상 정보로 판단한다', () => {
  const body = card().body
  const read = (over: Record<string, unknown>) =>
    publicQueue(parse({ queuedMessages: [card(over, '/compact')] })!).messages[0]!
  expect(read({})).not.toHaveProperty('command')
  expect(read({ body: { ...body, command: 'compact' }, targetAgent: 'codex' })).toMatchObject({
    command: true,
    targetAgent: 'codex',
  })
  expect(read({ body: { ...body, origin: 'automation-run' } })).toMatchObject({ automationRun: true })
})
