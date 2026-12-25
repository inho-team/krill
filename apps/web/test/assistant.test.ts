import { expect, test } from 'vitest'
import { DEFAULT_ASSISTANT, visibleRequest } from '@pitter/protocol'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient, summary } from './fake-client.js'

test('비서는 선택한 스페이스와 분리된 메인 탭 하나를 유지한다', () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  f.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  store.openAssistant()
  const id = store.get().activeTabId!
  store.selectWorktree({ hostId: 'remote', worktreeId: 'other' })
  store.openAssistant()
  expect(store.get().tabs).toHaveLength(1)
  expect(store.sendAgent(id, 'check')).toBe(true)
  expect(f.sent.at(-1)).toMatchObject({ type: 'agent.assistant', hostId: 'h1', text: 'check' })
  expect(f.sent.at(-1)).not.toHaveProperty('worktreeId')
  const assistant = { hostId: 'h1', sessionId: 'main', worktreeId: 'private' }
  f.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistant })
  f.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [summary({ sessionId: 'main' })],
    available: ['codex'],
  })
  expect(store.get().tabs[0]).toMatchObject({ assistant: true, sessionId: 'main', title: 'Pitter' })
  store.closeAgentSession(id)
  expect(f.sent.some((m) => m.type === 'agent.close')).toBe(false)
  store.openAssistant()
  expect(store.get().tabs[0]).toMatchObject({ assistant: true, sessionId: 'main', hostId: 'h1' })
  store.attachAgent('h1', 'main')
  expect(store.get().tabs).toHaveLength(1)
})

test('새 대화로 시작하면 비서 탭이 앞 세션을 떼고 바뀐 설정을 비춘다', () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  f.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  const assistant = { hostId: 'h1', sessionId: 'main', worktreeId: 'private' }
  const assistantBot = { ...DEFAULT_ASSISTANT, name: '하루', engine: 'claude' as const, model: 'opus' }
  f.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistant, assistantBot })
  const sessions = [summary({ sessionId: 'main', agent: 'codex' })]
  store.openAssistant()
  f.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions, available: ['codex', 'claude'] })
  // 열려 있는 대화는 설정을 바꿔도 앞 에이전트로 이어진다.
  expect(store.get().tabs[0]).toMatchObject({ title: '하루', agent: 'codex', sessionId: 'main' })
  f.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistantBot, assistantPast: [assistant] })
  const tab = store.get().tabs[0]!
  expect(tab).toMatchObject({ assistant: true, title: '하루', agent: 'claude', model: 'opus', hostId: 'h1' })
  expect(tab).toMatchObject({ sessionId: undefined })
  expect(store.sendAgent(tab.id, 'hi')).toBe(true)
  expect(f.sent.at(-1)).toMatchObject({ type: 'agent.assistant', text: 'hi' })
  // 만드는 사이에 다른 Bot이 바뀌어도 보내던 글을 지우지 않는다.
  f.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistantBot })
  expect(store.get().tabs[0]).toMatchObject({ pendingText: 'hi' })
  // 앞 대화는 비서 탭과 따로 열린다.
  store.attachAgent('h1', 'main')
  expect(store.get().tabs).toHaveLength(2)
})

test.each(['Pitter', 'Krill'])('%s 이름으로 저장된 비서 대화에서 내 요청만 보인다', (name) => {
  expect(visibleRequest(`당신은 ${name}의 개인 비서입니다. 안내\n\n[Pitter 사용자 요청]\n오늘 할 일`)).toBe(
    '오늘 할 일',
  )
})

test('이름을 바꾸기 전에 보낸 요청도 사용자의 글만 보인다', () => {
  const scoped = '[Krill 작업 대상 JSON]\n{"hostId":"h"}\n[Krill 사용자 요청]\n확인해 줘'
  expect(visibleRequest(scoped)).toBe('확인해 줘')
  expect(visibleRequest(`당신은 Krill의 개인 비서입니다. 안내\n\n[Krill 사용자 요청]\n${scoped}`)).toBe('확인해 줘')
  expect(visibleRequest('[Krill 사용자 요청]이라는 글')).toBe('[Krill 사용자 요청]이라는 글')
})
