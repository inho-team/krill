import type { AgentItem, AgentModel, PendingAsk, QueuedMessage } from '@pitter/protocol'
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { agentsAt, assistantHost, openChat, planOf, startSettings } from '../src/state/delegate'
import { Drafts } from '../src/state/drafts'
import { applyMessage, applyTree, EMPTY, type Lists } from '../src/state/lists'
import { parseMarkdown, canOpen } from '../src/state/markdown'
import { PressGate, SETTLE_MS } from '../src/state/press'
import { answersInline, askKey, modelNow, moveAction, nextAsk, talkRows } from '../src/state/talk'
import { homeOf, whoIs } from '../src/state/views'
import { approvalItem, greeting, trees } from './fixture'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('화면이 바뀐 직후와 방금 누른 직후의 누름은 받지 않는다', () => {
  let now = 1000
  const gate = new PressGate(() => now)
  expect(gate.tap()).toBe(true)
  now += 200
  expect(gate.tap()).toBe(false)
  now += SETTLE_MS - 200
  expect(gate.open()).toBe(true)
  gate.changed()
  expect(gate.tap()).toBe(false)
  now += SETTLE_MS
  expect(gate.tap()).toBe(true)
  // 시계가 뒤로 가도 단추가 잠긴 채로 남지 않는다.
  now -= 60_000
  expect(gate.tap()).toBe(true)
})

const ask = (id: string): PendingAsk => ({ hostId: 'h', sessionId: 's', item: approvalItem(id, id, '') })
test('차례로 답할 때 보던 질문을 지키고, 미룬 것은 뒤로 보낸다', () => {
  const [a, b, c] = [ask('a'), ask('b'), ask('c')]
  const next = (all: PendingAsk[], later: string[], first?: string) => nextAsk(all, later, first)?.item.id
  expect(next([a, b, c], [])).toBe('a')
  expect(next([a, b, c], [], askKey(b))).toBe('b')
  expect(next([a, c], [], askKey(b))).toBe('a')
  expect(next([a, b, c], [askKey(a)])).toBe('b')
  expect(next([a, b], [askKey(b), askKey(a)])).toBe('b')
  expect(next([], [])).toBeUndefined()
})

test('다 보이지 않는 승인과 고를 것이 많은 질문은 줄 안에서 답하지 않는다', () => {
  expect(answersInline(approvalItem('p', 'push', 'git push'))).toBe(true)
  expect(answersInline(approvalItem('p', 'push', 'x'.repeat(300)))).toBe(false)
  expect(answersInline(approvalItem('p', 'push', '1\n2\n3\n4\n5\n6'))).toBe(false)
  const question = (n: number, more = {}): AgentItem => ({
    id: 'q',
    revision: 1,
    kind: 'question',
    ask: {
      state: 'pending',
      questions: [
        {
          id: 'q',
          text: '?',
          options: Array.from({ length: n }, (_, i) => ({ id: `${i}`, label: `${i}` })),
          multi: false,
          skippable: false,
          ...more,
        },
      ],
    },
  })
  expect(answersInline(question(3))).toBe(true)
  expect(answersInline(question(4))).toBe(false)
  expect(answersInline(question(2, { multi: true }))).toBe(false)
  expect(answersInline(question(2, { free: { multiline: false, allowEmpty: false } }))).toBe(false)
})

test('이어진 도구와 생각은 한 줄로 묶고, 사람이 알아야 할 턴의 끝만 남긴다', () => {
  const tool = (id: string): AgentItem => ({
    id,
    revision: 1,
    kind: 'tool',
    tool: { name: 'Bash', input: 'ls', state: 'completed' },
  })
  const rows = talkRows([
    { id: 'u', revision: 1, kind: 'user', text: '해 줘' },
    tool('1'),
    { id: 't', revision: 1, kind: 'turn', label: 'completed' },
    { id: 'r', revision: 1, kind: 'reasoning' },
    tool('2'),
    { id: 'a', revision: 1, kind: 'assistant', text: '됐어요' },
    { id: 'f', revision: 1, kind: 'turn', label: 'failed' },
  ])
  expect(rows.map((r) => ('run' in r ? r.run.map((i) => i.id).join('') : r.key))).toEqual(['u', '1r2', 'a', 'f'])
})

test('쓰던 글은 앱이 꺼져도 남고, 깨진 파일은 버린다', () => {
  let file: string | undefined
  const store = {
    read: () => file,
    write: (v: string) => void (file = v),
    remove: () => void (file = undefined),
  }
  const d = new Drafts(store)
  d.set('a', '쓰던 글')
  expect(file).toBeUndefined()
  vi.advanceTimersByTime(400)
  expect(new Drafts(store).get('a')).toBe('쓰던 글')
  d.set('a', '')
  d.save()
  expect(new Drafts(store).get('a')).toBe('')
  file = '{깨짐'
  expect(new Drafts(store).get('a')).toBe('')
  d.clear()
  expect(file).toBeUndefined()
})

const lists = (): Lists => {
  let l = EMPTY
  for (const m of greeting()) l = applyMessage(l, m.type === 'agents.changed' ? { ...m, available: ['claude'] } : m)
  for (const [id, repos] of Object.entries(trees)) l = applyTree(l, id, repos)
  return l
}
test('맡기기: 빠진 것을 알리고, 열린 대화가 있는 Bot은 이어 말한다', () => {
  const l = lists()
  const where = { hostId: 'laptop', worktreeId: 'tabs' }
  const text = '해 줘'
  const seoha = { kind: 'member', id: 'seoha' } as const
  const harin = { kind: 'member', id: 'harin' } as const
  expect(planOf(l, { text: ' ', fresh: false })).toEqual({ kind: 'missing', what: 'text' })
  expect(planOf(l, { text, fresh: false })).toEqual({ kind: 'missing', what: 'who' })
  expect(planOf(l, { text, who: harin, fresh: false })).toEqual({ kind: 'missing', what: 'where' })
  expect(planOf(l, { text, who: harin, where: { hostId: 'server', worktreeId: 'x' }, fresh: false }).kind).toBe(
    'missing',
  )
  expect(planOf(l, { text, who: seoha, where, fresh: false })).toMatchObject({
    kind: 'continue',
    session: { hostId: 'laptop', sessionId: 'release' },
  })
  const create = { kind: 'create', ...where, agent: 'claude', memberId: 'seoha' }
  expect(planOf(l, { text, who: seoha, where, fresh: true })).toEqual(create)
  expect(planOf(l, { text, who: { kind: 'agent', agent: 'codex' }, where, fresh: false }).kind).toBe('noAgent')
  expect(homeOf(l, 'seoha')).toMatchObject({ hostId: 'laptop', worktreeId: 'release' })
  expect(homeOf(l, 'harin')).toBeUndefined()
  expect(agentsAt(l, 'server')).toEqual([])
})

test('비서가 이미 있으면 새로 열지 않고, 터미널 에이전트에는 이어 말하지 않는다', () => {
  const l = lists()
  expect(assistantHost(l)).toBeUndefined()
  const { assistant: _gone, ...teams } = l.teams!
  expect(assistantHost({ ...l, teams })).toBe('laptop')
  expect(whoIs(l, { hostId: 'laptop', sessionId: 'assistant' }).assistant).toBe(true)
  expect(whoIs(l, { hostId: 'laptop', sessionId: 'release' })).toMatchObject({ name: '서하', host: '노트북' })
  const seoha = l.teams!.members.find((m) => m.id === 'seoha')
  const sessions = { laptop: l.sessions['laptop']!.map((s) => ({ ...s, terminalId: s.sessionId })) }
  expect(openChat({ ...l, sessions }, seoha)).toBeUndefined()
})

test('한글이 바로 붙은 굵은 글과 표를 읽고, 웹 주소만 연다', () => {
  const [p, table] = parseMarkdown('**설치(맥)**은 됐어요\n\n| a | b |\n| --- | --- |\n| 1 | 2 |').children
  expect(p).toMatchObject({ children: [{ type: 'strong' }, { type: 'text', value: '은 됐어요' }] })
  expect(table?.type).toBe('table')
  expect([canOpen('https://a.b'), canOpen('file:///etc'), canOpen('/src/a.ts')]).toEqual([true, false, false])
})

test('기다리는 말은 옆의 말을 기준으로 옮기고, 끝에서는 옮기지 않는다', () => {
  const q = ['a', 'b', 'c'].map((id): QueuedMessage => ({
    id,
    text: id,
    version: '1',
    state: 'waiting',
    held: false,
    editable: true,
  }))
  expect(moveAction(q, 'b', -1)).toEqual({ op: 'move', messageId: 'b', side: 'before', anchorId: 'a' })
  expect(moveAction(q, 'b', 1)).toEqual({ op: 'move', messageId: 'b', side: 'after', anchorId: 'c' })
  expect(moveAction(q, 'a', -1)).toBeUndefined()
  expect(moveAction(q, 'c', 1)).toBeUndefined()
  expect(moveAction(q, 'x', 1)).toBeUndefined()
})

test('고른 모델이 없으면 기본 모델을 지금 모델로 보고, 목록에 없는 모델은 지어내지 않는다', () => {
  const models: AgentModel[] = [
    { id: 'a', label: 'A', isDefault: false, efforts: [] },
    { id: 'b', label: 'B', isDefault: true, efforts: [{ value: 'high', label: 'High' }] },
  ]
  expect(modelNow(models, undefined)?.id).toBe('b')
  expect(modelNow(models, 'a')?.id).toBe('a')
  expect(modelNow(models, 'gone')).toBeUndefined()
})

{
  const o = {
    models: [
      {
        id: 'opus',
        label: 'Opus',
        isDefault: true,
        defaultEffort: 'medium',
        efforts: [
          { value: 'low', label: 'low' },
          { value: 'high', label: 'high' },
        ],
      },
      { id: 'sonnet', label: 'Sonnet', isDefault: false, efforts: [] },
    ],
    permissionModes: ['ask', 'full-access'] as const,
  }
  const options = { ...o, permissionModes: [...o.permissionModes] }

  test('고르지 않으면 아무것도 보내지 않아 컴퓨터의 기본값을 쓴다', () => {
    expect(startSettings(options, {})).toEqual({})
  })
  test('고르지 않았으면 Bot에 정해 둔 모델을 쓰고, 고르면 고른 것을 쓴다', () => {
    expect(startSettings(options, {}, 'sonnet')).toEqual({ model: 'sonnet' })
    expect(startSettings(options, { model: 'opus' }, 'sonnet')).toEqual({ model: 'opus' })
  })
  test('목록을 읽지 못했으면 Bot의 모델만 보낸다', () => {
    expect(startSettings(undefined, { model: 'opus', effort: 'high', permissionMode: 'ask' }, 'sonnet')).toEqual({
      model: 'sonnet',
    })
  })
  test('그 모델에 없는 추론 강도와 목록에 없는 권한은 보내지 않는다', () => {
    expect(startSettings(options, { model: 'sonnet', effort: 'high', permissionMode: 'auto' })).toEqual({
      model: 'sonnet',
    })
    expect(startSettings(options, { effort: 'high', permissionMode: 'full-access' })).toEqual({
      effort: 'high',
      permissionMode: 'full-access',
    })
  })
}
