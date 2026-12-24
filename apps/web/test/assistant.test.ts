import { expect, test } from 'vitest'
import { visibleRequest } from '../src/agent/Assistant.js'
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

test.each(['Pitter', 'Krill'])('%s 이름으로 저장된 비서 대화에서 내 요청만 보인다', (name) => {
  expect(visibleRequest(`당신은 ${name}의 개인 비서입니다. 안내\n\n[Krill 사용자 요청]\n오늘 할 일`)).toBe('오늘 할 일')
})
