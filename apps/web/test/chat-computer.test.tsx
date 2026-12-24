import type { ComputerAsk, ComputerSnapshot, ComputerUse } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { createPitterStore, type AgentTab } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const where = {
  session: { hostId: 'h1', sessionId: 's1' },
  hostId: 'h2',
  host: '맥미니',
  app: { id: 'com.apple.Numbers', name: 'Numbers' },
}
const useAsk = (over: object = {}): ComputerAsk => ({
  ...where,
  id: 'c1',
  kind: 'use',
  reason: '12월 표를 내보내기',
  running: true,
  browser: false,
  ...over,
})
const used = (over: Partial<ComputerUse> = {}): ComputerUse => ({ ...where, id: 'u1', state: 'allowed', ...over })

async function rig(session = 's1') {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  const agents = (status: 'working' | 'idle' = 'working') =>
    act(() =>
      fake.emit({
        v: 1,
        type: 'agents.changed',
        hostId: 'h1',
        sessions: [summary({ status }), summary({ sessionId: 's2', status })],
        available: ['claude'],
      }),
    )
  agents()
  store.attachAgent('h1', session)
  render(
    <I18nProvider lang="ko">
      <AgentPane store={store} tab={store.get().tabs[0] as AgentTab} active />
    </I18nProvider>,
  )
  await flush()
  const push = (snap: Partial<ComputerSnapshot>) =>
    act(() => fake.emit({ v: 1, type: 'computer.changed', asks: [], uses: [], ...snap }))
  const status = () => store.get().agents.h1!.map((s) => s.status)
  return { fake, store, agents, push, status }
}
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await flush()
}

test('부탁한 채팅에만 카드가 뜨고, 답을 보낸다', async () => {
  const t = await rig()
  t.push({ asks: [useAsk()] })
  const card = screen.getByRole('group', { name: '맥미니의 Numbers 앱을 조작하려고 해요' })
  expect(card.textContent).toContain('12월 표를 내보내기')
  expect(card.textContent).toContain('com.apple.Numbers')
  expect(card.textContent).not.toContain('꺼져')
  expect(card.textContent).not.toContain('탭')
  await click('허용')
  expect(t.fake.computerCalls).toEqual(['answer c1 true'])
  // 답한 카드는 목록이 올 때까지 다시 누를 수 없다.
  expect((screen.getByRole('button', { name: '거절' }) as HTMLButtonElement).disabled).toBe(true)
  t.push({ uses: [used()] })
  expect(screen.queryByRole('group')).toBeNull()
})

test('다른 채팅에는 보이지 않는다', async () => {
  const t = await rig('s2')
  t.push({ asks: [useAsk()], uses: [used()] })
  expect(screen.queryByRole('group')).toBeNull()
  expect(screen.queryByRole('button', { name: '멈춤' })).toBeNull()
})

test('꺼진 앱은 켤 값을, 브라우저는 모든 탭에 통한다는 것을 적는다', async () => {
  const t = await rig()
  t.push({ asks: [useAsk({ running: false, launch: 'com.google.Chrome', browser: true })] })
  const card = screen.getByRole('group').textContent
  expect(card).toContain('지금 꺼져 있어요')
  expect(card).toContain('com.google.Chrome')
  expect(card).toContain('모든 탭')
})

test('켜진 앱이어도 나중에 켤 실행 파일을 적는다', async () => {
  const t = await rig()
  t.push({ asks: [useAsk({ launch: 'C:\\Apps\\a.exe' })] })
  const card = screen.getByRole('group').textContent
  expect(card).toContain('C:\\Apps\\a.exe')
  expect(card).not.toContain('지금 꺼져 있어요')
})

test('앞으로 가져오기 카드는 동작과 글자 수를 보이고 거절할 수 있다', async () => {
  const t = await rig()
  const front: ComputerAsk = {
    ...where,
    id: 'f1',
    kind: 'front',
    reason: '메뉴',
    action: 'type',
    on: 'text 이름',
    chars: 12,
  }
  t.push({ asks: [front], uses: [used()] })
  const card = screen.getByRole('group', { name: '맥미니의 Numbers 창을 잠깐 앞으로 가져올까요?' }).textContent
  expect(card).toContain('글 입력: text 이름 (12자)')
  expect(card).toContain('화면과 키보드')
  expect(screen.getByRole('button', { name: '한 번 허용' })).toBeTruthy()
  await click('거절')
  expect(t.fake.computerCalls).toEqual(['answer f1 false'])
})

test('조작 중이면 멈추고, 거절한 것은 허용으로 바꾼다', async () => {
  const t = await rig()
  t.push({
    uses: [
      used(),
      used({ id: 'u2', app: { id: 'a.Mail', name: 'Mail' } }),
      used({ id: 'u3', state: 'denied', app: { id: 'a.Notes', name: 'Notes' } }),
    ],
  })
  expect(screen.getByText('Numbers, Mail 조작 중 · 맥미니')).toBeTruthy()
  expect(screen.getByText('Notes 조작을 거절했어요 · 맥미니')).toBeTruthy()
  await click('멈춤')
  await click('Notes 허용으로 바꾸기')
  expect(t.fake.computerCalls).toEqual(['stop h1/s1', 'permit u3'])
})

test('실패하면 알리고 다시 누를 수 있다', async () => {
  const t = await rig()
  t.push({ asks: [useAsk()] })
  t.fake.computerFail.error = new Error('끊김')
  await click('허용')
  expect(t.store.get().notices.at(-1)!.message).toBe('끊김')
  expect((screen.getByRole('button', { name: '허용' }) as HTMLButtonElement).disabled).toBe(false)
})

test('카드가 있는 채팅은 나를 기다리는 것으로 보이고, 답하면 돌아온다', async () => {
  const t = await rig()
  t.push({ asks: [useAsk()] })
  expect(t.status()).toEqual(['attention', 'working'])
  t.agents('idle')
  expect(t.status()).toEqual(['attention', 'idle'])
  t.push({})
  expect(t.status()).toEqual(['idle', 'idle'])
  // 카드와 상관없는 목록은 새로 만들지 않는다.
  const before = t.store.get().agents.h1
  t.push({ uses: [used()] })
  expect(t.store.get().agents.h1).toBe(before)
})
