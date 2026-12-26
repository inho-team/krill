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

test('keeps drafts apart when switching between two hosts with the same name and run ID, and clears only the closed pane', async () => {
  const { store, mount, fake } = rig()
  const left = mount(0)
  const right = mount(1)
  await waitFor(() => expect(left.result.current.target && right.result.current.target).toBeTruthy())
  for (let i = 0; i < 20; i++) {
    act(() => left.result.current.toggle())
    if (i === 0) act(() => left.result.current.draft.setText('left'))
    expect(right.result.current.open).toBe(false)
  }
  act(() => right.result.current.toggle())
  act(() => right.result.current.draft.setText('right'))
  left.result.current.memory.saveReading({ identity: conversation, source: undefined, top: 620 })
  expect(right.result.current.memory.reading).toBeUndefined()
  left.unmount()
  right.unmount()
  const pane = { hostId: 'left', terminalId: 'term', title: 'zsh' }
  expect(store.terminalMemory(pane).draft?.text).toBe('left')
  expect(store.terminalMemory(pane).reading?.top).toBe(620)
  expect(fake.sent).toHaveLength(0)
  store.closeTerminal(pane)
  store.attachTerminal('left', 'term', 'zsh')
  expect(store.terminalMemory(pane).draft).toBeUndefined()
  expect(store.terminalMemory(pane).reading).toBeUndefined()
  expect(store.terminalMemory({ ...pane, hostId: 'right' }).draft?.text).toBe('right')
})

test.each([true, false])(
  'reopening a pane while sending waits for the response and prevents a duplicate send (success %s)',
  async (success) => {
    const { mount, request } = rig()
    const first = mount(0)
    await waitFor(() => expect(first.result.current.target).toBeTruthy())
    act(() => first.result.current.toggle())
    await waitFor(() => expect(first.result.current.blocked).toBe(false))
    act(() => first.result.current.draft.setText('just once'))
    let finish!: () => void
    request.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = () => (success ? resolve(conversation) : reject(new Error()))
        }),
    )
    await act(async () => {
      void first.result.current.send('just once', [], true)
    })
    first.unmount()
    const next = mount(0)
    expect(next.result.current.blocked).toBe(true)
    await act(async () => finish())
    await waitFor(() => expect(next.result.current.view).toBeTruthy())
    expect(next.result.current.draft.text).toBe(success ? '' : 'just once')
    expect(next.result.current.failed).toBe(success ? false : 'delivery')
    expect(next.result.current.blocked).toBe(!success)
    expect(request.mock.calls.filter(([, a]) => a.kind === 'send')).toHaveLength(1)
    next.unmount()
  },
)
