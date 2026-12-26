// @vitest-environment jsdom
import type { LogChunk, LogRequest } from '@pitter/protocol'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore, usePitter, type LogTab, type PitterStore } from '../src/api/store.js'
import { LogPane } from '../src/logs/LogPane.js'
import { fakeClient } from './fake-client.js'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function rig(read: (r: LogRequest) => LogChunk) {
  const asked: LogRequest[] = []
  const { client } = fakeClient()
  client.logs = {
    read: async (r) => {
      asked.push(r)
      return read(r)
    },
  }
  const store = createPitterStore(client)
  store.openLog({ kind: 'app' }, 'Pitter app')
  render(<Pane store={store} />)
  return { asked, store }
}
function Pane({ store }: { store: PitterStore }) {
  const tab = usePitter(store, (s) => s.tabs.find((t) => t.kind === 'log')) as LogTab
  return <LogPane store={store} tab={tab} active />
}
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
const line = (seq: number, text: string, level: 'info' | 'error' = 'info') => ({ seq, at: '', level, text })

test('asks only for new lines, and shows from the start when the server restarts', async () => {
  let chunk: LogChunk = { log: 'A', lines: [line(1, 'one')] }
  const { asked } = rig(() => chunk)
  await tick()
  chunk = { log: 'A', lines: [line(2, 'two')] }
  await tick(1000)
  expect(asked[1]).toEqual({ source: { kind: 'app' }, log: 'A', after: 1 })
  expect(screen.getByRole('log').textContent).toContain('one')
  expect(screen.getByRole('log').textContent).toContain('two')
  chunk = { log: 'B', lines: [line(1, 'fresh')] }
  await tick(1000)
  expect(screen.getByRole('log').textContent).not.toContain('one')
  expect(screen.getByRole('log').textContent).toContain('fresh')
})

test('filters by level and text, clears, and pauses', async () => {
  const { asked } = rig((r) => ({ log: 'A', lines: r.log ? [] : [line(1, 'hello'), line(2, 'boom', 'error')] }))
  await tick()
  fireEvent.change(screen.getByLabelText('Level'), { target: { value: 'error' } })
  expect(screen.queryByText('hello')).toBeNull()
  expect(screen.getByText('boom')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Find in logs'), { target: { value: 'zzz' } })
  expect(screen.getByText('No lines match.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(screen.getByText('Nothing logged yet.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
  const n = asked.length
  await tick(5000)
  expect(asked).toHaveLength(n)
})

test('shows the reason when it cannot read, and asks again slowly', async () => {
  let down = true
  const { asked } = rig(() => {
    if (down) throw new Error('Shutdown')
    return { log: 'A', lines: [line(1, 'back')] }
  })
  await tick()
  expect(screen.getByRole('alert').textContent).toBe('Shutdown')
  await tick(4000)
  expect(asked).toHaveLength(1)
  down = false
  await tick(1000)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('back')).toBeTruthy()
})

test('keeps a single log tab and changes its source', async () => {
  const { store, asked } = rig(() => ({ log: '', lines: [] }))
  await tick()
  act(() => store.openLog({ kind: 'device', deviceId: 'ios:1' }, 'iOS · phone'))
  await tick()
  expect(store.get().tabs).toHaveLength(1)
  // The name of the current source stays even if its device is off.
  expect(screen.getByLabelText<HTMLSelectElement>('Log source').selectedOptions[0]!.textContent).toBe('iOS · phone')
  fireEvent.click(screen.getByLabelText('Include system logs'))
  await tick()
  expect(asked.at(-1)!.source).toEqual({ kind: 'device', deviceId: 'ios:1', system: true })
})
