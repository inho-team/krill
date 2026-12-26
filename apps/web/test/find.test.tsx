import { act, fireEvent, render, screen } from '@testing-library/react'
import type { FoundText } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { FindDialog, type FindMode } from '../src/git/FindDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

const REF = { hostId: 'h1', worktreeId: 'wt-1' }
beforeEach(() => {
  vi.useFakeTimers()
  // Absent in jsdom.
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => vi.useRealTimers())
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

function open(mode: FindMode, fake = fakeClient()) {
  const onOpen = vi.fn()
  const view = render(
    <I18nProvider lang="en">
      <FindDialog
        client={fake.client}
        worktree={REF}
        mode={mode}
        onMode={() => {}}
        onOpen={onOpen}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
  const field = screen.getByRole('combobox')
  return { fake, onOpen, view, field, type: (value: string) => fireEvent.change(field, { target: { value } }) }
}
const options = () => screen.queryAllByRole('option').map((o) => o.getAttribute('aria-label'))
const named = (...paths: string[]) => ({ files: paths.map((path) => ({ path, binary: false })), truncated: false })

test('new input cancels the previous search, and late answers are dropped', async () => {
  const { fake, type } = open('name')
  const asked: { query: string; signal: AbortSignal; answer(): void }[] = []
  fake.files.find = (query, signal) =>
    new Promise((done) => asked.push({ query, signal, answer: () => done(named(`${query}.md`)) }))
  type('o')
  type('ol')
  await wait(100)
  expect(asked.map((a) => a.query)).toEqual(['ol'])
  type('new')
  await wait(100)
  expect(asked[0]!.signal.aborted).toBe(true)
  asked[1]!.answer()
  await wait(0)
  asked[0]!.answer()
  await wait(0)
  expect(options()).toEqual(['new.md'])
})

test('arrows select and Enter opens; Enter during Hangul composition does not open', async () => {
  const { fake, type, field, onOpen } = open('name')
  fake.files.find = async () => named('a.md', 'b.md')
  type('m')
  await wait(100)
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  expect(screen.getByRole('option', { selected: true }).getAttribute('aria-label')).toBe('b.md')
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
  expect(onOpen).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(onOpen).toHaveBeenCalledWith('b.md', undefined)
})

test('Enter pressed before the answer opens the new result, not the earlier one', async () => {
  const { fake, type, field, onOpen } = open('name')
  fake.files.find = async (query) => named(`${query}.md`)
  type('old')
  await wait(100)
  type('new')
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(onOpen).not.toHaveBeenCalled()
  await wait(100)
  expect(onOpen.mock.calls).toEqual([['new.md', undefined]])
})

test('content search passes the options and opens at the chosen line, and says when results are truncated', async () => {
  const { fake, type, onOpen } = open('text')
  const asked: object[] = []
  const found: FoundText = {
    files: [{ path: 'src/a.ts', matches: [{ line: 7, before: '  const ', match: 'x', after: ' = 1' }] }],
    total: 900,
    truncated: true,
  }
  fake.files.search = async (a) => (asked.push(a), found)
  fireEvent.click(screen.getByRole('button', { name: 'Match case' }))
  type('x')
  await wait(300)
  expect(asked).toEqual([{ worktree: 'wt-1', query: 'x', caseSensitive: true, wholeWord: false, regex: false }])
  expect(screen.getByText(/Showing the first 1 results/)).toBeTruthy()
  fireEvent.click(screen.getByRole('option', { name: 'src/a.ts:7' }))
  expect(onOpen).toHaveBeenCalledWith('src/a.ts', 7)
})

test('an unfinished regular expression shows guidance, not an error', async () => {
  const { fake, type } = open('text')
  fake.files.search = async () => ({ files: [], total: 0, truncated: false, badPattern: true })
  type('(')
  await wait(300)
  expect(screen.getByRole('status').textContent).toBe('This regular expression isn’t valid.')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('shows the reason for a failure, and reopening keeps the search text', async () => {
  const { fake, type, view } = open('name')
  fake.files.find = async () => {
    throw new Error('offline')
  }
  type('a')
  await wait(100)
  expect(screen.getByRole('alert').textContent).toBe('offline')
  view.unmount()
  expect((open('name', fake).field as HTMLInputElement).value).toBe('a')
})
