import { expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'

test('작업 화면은 탭 하나만 열고, 다시 고르면 그 탭으로 간다', () => {
  const store = createPitterStore(fakeClient().client)
  store.openView('board', '칸반 보드')
  store.openView('calendar', '일정')
  const { shows } = store.get()
  store.openView('board', '칸반 보드')
  expect(store.get().tabs.map((t) => t.id)).toEqual(['view-board', 'view-calendar'])
  expect(store.get().activeTabId).toBe('view-board')
  // 대화방이 탭을 덮고 있을 때 걷히게 한다.
  expect(store.get().shows).toBeGreaterThan(shows)
})

test('영상은 고를 작업을 넘기고, 고정과 색은 그대로 둔다', () => {
  const store = createPitterStore(fakeClient().client)
  store.openView('videos', '영상')
  store.pinTab('view-videos', true)
  store.openView('videos', '영상', 'job1')
  expect(store.get().tabs).toEqual([
    { id: 'view-videos', kind: 'view', view: 'videos', title: '영상', pinned: true, pick: { id: 'job1' } },
  ])
})

test('닫은 작업 화면을 되살리고, 그사이 다시 열었으면 둘이 되지 않는다', async () => {
  const store = createPitterStore(fakeClient().client)
  store.openView('knowledge', '지식')
  store.closeTab('view-knowledge')
  expect(store.get().tabs).toEqual([])
  await store.reopenTab()
  expect(store.get().tabs.map((t) => t.id)).toEqual(['view-knowledge'])
  store.closeTab('view-knowledge')
  store.openView('knowledge', '지식')
  await store.reopenTab()
  expect(store.get().tabs).toHaveLength(1)
})
