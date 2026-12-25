import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore, type TerminalTab, usePitter } from '../src/api/store.js'
import { useTerminalChat } from '../src/terminal/TerminalChat.js'
import { fakeClient } from './fake-client.js'

const conversation = { agent: 'codex', sessionId: 's', incarnation: 'run', status: 'idle' } as const
function rig() {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  const request = vi.spyOn(store, 'terminalChat').mockResolvedValue(conversation)
  for (const host of ['left', 'right']) store.attachTerminal(host, 'term', 'zsh')
  const mount = (index: number) =>
    renderHook(() => {
      const tab = usePitter(store, (s) => s.tabs[index]) as TerminalTab
      return useTerminalChat(store, tab.panes[0]!, true, false)
    })
  return { store, request, mount, fake }
}

test('이름과 실행 ID까지 같은 두 호스트에서 전환해도 초안을 구분하고 닫은 칸만 비운다', async () => {
  const { store, mount, fake } = rig()
  const left = mount(0)
  const right = mount(1)
  await waitFor(() => expect(left.result.current.target && right.result.current.target).toBeTruthy())
  for (let i = 0; i < 20; i++) {
    act(() => left.result.current.toggle())
    if (i === 0) act(() => left.result.current.draft.setText('왼쪽'))
    expect(right.result.current.open).toBe(false)
  }
  act(() => right.result.current.toggle())
  act(() => right.result.current.draft.setText('오른쪽'))
  left.result.current.memory.saveReading({ identity: conversation, source: undefined, top: 620 })
  expect(right.result.current.memory.reading).toBeUndefined()
  left.unmount()
  right.unmount()
  const pane = { hostId: 'left', terminalId: 'term', title: 'zsh' }
  expect(store.terminalMemory(pane).draft?.text).toBe('왼쪽')
  expect(store.terminalMemory(pane).reading?.top).toBe(620)
  expect(fake.sent).toHaveLength(0)
  store.closeTerminal(pane)
  store.attachTerminal('left', 'term', 'zsh')
  expect(store.terminalMemory(pane).draft).toBeUndefined()
  expect(store.terminalMemory(pane).reading).toBeUndefined()
  expect(store.terminalMemory({ ...pane, hostId: 'right' }).draft?.text).toBe('오른쪽')
})

test.each([true, false])('전송 중 칸을 다시 열면 응답을 기다리고 중복 전송을 막는다 (성공 %s)', async (success) => {
  const { mount, request } = rig()
  const first = mount(0)
  await waitFor(() => expect(first.result.current.target).toBeTruthy())
  act(() => first.result.current.toggle())
  await waitFor(() => expect(first.result.current.blocked).toBe(false))
  act(() => first.result.current.draft.setText('한 번만'))
  let finish!: () => void
  request.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        finish = () => (success ? resolve(conversation) : reject(new Error()))
      }),
  )
  await act(async () => {
    void first.result.current.send('한 번만', [], true)
  })
  first.unmount()
  const next = mount(0)
  expect(next.result.current.blocked).toBe(true)
  await act(async () => finish())
  await waitFor(() => expect(next.result.current.view).toBeTruthy())
  expect(next.result.current.draft.text).toBe(success ? '' : '한 번만')
  expect(next.result.current.failed).toBe(success ? false : 'delivery')
  expect(next.result.current.blocked).toBe(!success)
  expect(request.mock.calls.filter(([, a]) => a.kind === 'send')).toHaveLength(1)
  next.unmount()
})
