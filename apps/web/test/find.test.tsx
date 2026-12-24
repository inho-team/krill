import { act, fireEvent, render, screen } from '@testing-library/react'
import type { FoundText } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { FindDialog, type FindMode } from '../src/git/FindDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

const REF = { hostId: 'h1', worktreeId: 'wt-1' }
beforeEach(() => {
  vi.useFakeTimers()
  // jsdom에는 없다.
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

test('새로 입력하면 앞 찾기를 끊고, 늦게 온 답은 버린다', async () => {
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

test('화살표로 고르고 Enter로 연다. 한글을 조합하는 Enter는 열지 않는다', async () => {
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

test('답이 오기 전에 누른 Enter는 앞 결과가 아니라 새 결과를 연다', async () => {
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

test('내용 찾기는 조건을 넘기고, 고른 줄로 연다. 결과가 잘리면 알린다', async () => {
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

test('쓰다 만 정규식은 오류가 아니라 안내로 보인다', async () => {
  const { fake, type } = open('text')
  fake.files.search = async () => ({ files: [], total: 0, truncated: false, badPattern: true })
  type('(')
  await wait(300)
  expect(screen.getByRole('status').textContent).toBe('This regular expression isn’t valid.')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('실패하면 이유를 보이고, 다시 열면 찾던 글이 남아 있다', async () => {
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
