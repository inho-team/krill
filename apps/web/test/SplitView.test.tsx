import { fireEvent, render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore, type TerminalTab } from '../src/api/store.js'
import { SplitView } from '../src/terminal/SplitView.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))

test('split right adds pane with new terminal in same worktree', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  store.attachTerminal('h1', 'term-1', 'zsh')
  const tabId = store.get().tabs[0]!.id
  const done = store.splitRight(tabId)
  const open = fake.sent.find((m) => m.type === 'terminal.open')
  expect(open).toMatchObject({ hostId: 'h1', worktreeId: 'wt-main' })
  fake.emit({
    v: 1,
    type: 'terminal.opened',
    reqId: (open as { reqId: string }).reqId,
    hostId: 'h1',
    terminalId: 'term-2',
  })
  await done
  const tab = store.get().tabs[0] as TerminalTab
  const { container } = render(
    <SplitView tab={tab} onResize={() => {}} renderPane={(p) => <span>{p.terminalId}</span>} />,
  )
  expect([...container.querySelectorAll('[data-pane]')].map((e) => e.textContent)).toEqual(['term-1', 'term-2'])
  expect(container.querySelectorAll('[role="separator"]')).toHaveLength(1)
})

test('drag clamps pane width to 240', () => {
  const tab = {
    id: 't',
    kind: 'terminal' as const,
    panes: [
      { hostId: 'h1', terminalId: 'a', title: 'a' },
      { hostId: 'h1', terminalId: 'b', title: 'b' },
    ],
    sizes: [0.5, 0.5],
  }
  const onResize = vi.fn()
  const { container } = render(<SplitView tab={tab} onResize={onResize} renderPane={() => null} />)
  const root = container.firstElementChild as HTMLElement
  root.getBoundingClientRect = () => ({
    left: 0,
    width: 1000,
    top: 0,
    height: 600,
    right: 1000,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON() {},
  })
  const sep = container.querySelector('[role="separator"]')!
  fireEvent.pointerDown(sep, { clientX: 500 })
  fireEvent.pointerMove(window, { clientX: 100 })
  fireEvent.pointerUp(window, { clientX: 100 })
  const last = onResize.mock.calls.at(-1)![0] as number[]
  expect(last[0]).toBeCloseTo(0.24)
  expect(last[1]).toBeCloseTo(0.76)
  fireEvent.pointerDown(sep, { clientX: 500 })
  fireEvent.pointerMove(window, { clientX: 990 })
  const right = onResize.mock.calls.at(-1)![0] as number[]
  expect(right[1]).toBeCloseTo(0.24)
  // Ends the drag when a system action interrupts.
  const calls = onResize.mock.calls.length
  fireEvent.pointerCancel(window)
  fireEvent.pointerMove(window, { clientX: 300 })
  expect(onResize.mock.calls).toHaveLength(calls)
})

test('split panes remember focus, and a newly opened terminal selects its pane', () => {
  const panes = ['a', 'b', 'c'].map((terminalId) => ({ hostId: 'h1', terminalId, title: terminalId }))
  const view = (count: number) => (
    <SplitView
      tab={{ id: 't', kind: 'terminal', panes: panes.slice(0, count), sizes: Array(count).fill(1 / count) }}
      onResize={() => {}}
      renderPane={(p, selected) => <button aria-pressed={selected}>{p.title}</button>}
    />
  )
  const { getByRole, rerender } = render(view(2))
  const selected = () => getByRole('button', { pressed: true }).textContent
  expect(selected()).toBe('b')
  fireEvent.focus(getByRole('button', { name: 'a' }))
  rerender(view(2))
  expect(selected()).toBe('a')
  rerender(view(3))
  expect(selected()).toBe('c')
})

test('splits right away in the created worktree even when the new terminal is not in the list yet', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  const ref = { hostId: 'h1', worktreeId: 'wt-main' }
  const opened = store.openTerminal(ref, 'zsh')
  const reply = (at: number, terminalId: string) => {
    const request = fake.sent.filter((m) => m.type === 'terminal.open')[at]!
    expect(request).toMatchObject(ref)
    fake.emit({ v: 1, type: 'terminal.opened', reqId: request.reqId, hostId: ref.hostId, terminalId })
  }
  reply(0, 'fresh')
  await opened
  const split = store.splitPane(store.get().tabs[0]!.id, 'down')
  reply(1, 'below')
  await split
  expect(store.get().tabs[0]).toMatchObject({ panes: [{ terminalId: 'fresh' }, { terminalId: 'below' }] })
})
