import type { ReviewNote } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { FileView } from '../src/git/FileView.js'
import { fenced, noteMessage } from '../src/git/notes.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const REF = { hostId: 'h1', worktreeId: 'wt-main' }
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })

/** 'one\ntwo\nthree'의 가운데 줄을 TWO로 바꾸고 four를 더한 비교를 연다. */
async function open(fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })) {
  fake.client.git.diff = async () => ({ kind: 'text', ...diff })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  const agents = (sessions = [summary()]) =>
    act(() => fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions, available: ['claude', 'codex'] }))
  agents()
  render(
    <I18nProvider lang="en">
      <FileView store={store} tab={{ id: 'f', kind: 'file', ...REF, path: 'a.md', diff: { staged: false } }} />
    </I18nProvider>,
  )
  await flush()
  return { fake, store, agents }
}
let diff = { original: 'one\ntwo\nthree\n', modified: 'one\nTWO\nthree\nfour\n' }
const write = async (text: string) => {
  fireEvent.change(screen.getByRole('textbox', { name: /^Note on/ }), { target: { value: text } })
  fireEvent.click(button('Add note'))
  await flush()
}

test('줄 번호를 눌러 범위를 고르고 메모를 단다', async () => {
  const { fake } = await open()
  fireEvent.click(document.querySelector('[data-diff="+"] button')!)
  fireEvent.click(button('Add a note on line 4'))
  expect(screen.getByText('Note on line 2–4')).toBeTruthy()
  await write('make it lower case')
  expect(fake.review.notes).toMatchObject([
    { ...REF, path: 'a.md', side: 'new', startLine: 2, endLine: 4, excerpt: 'TWO\nthree\nfour', state: 'draft' },
  ])
  expect(screen.getByText('make it lower case')).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
})

test('지운 줄에는 바꾸기 전 파일의 줄로 단다', async () => {
  const { fake } = await open()
  fireEvent.click(document.querySelector('[data-diff="-"] button')!)
  expect(screen.getByText('Note on old line 2')).toBeTruthy()
  await write('keep this')
  expect(fake.review.notes).toMatchObject([{ side: 'old', startLine: 2, excerpt: 'two' }])
})

test('저장하지 못하면 쓰던 글을 남긴다', async () => {
  const { fake, store } = await open()
  fake.review.fail = new Error('down')
  fireEvent.click(button('Add a note on line 4'))
  await write('do not lose me')
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('do not lose me')
  expect(store.get().notices.at(-1)!.message).toContain('down')
})

const note = (over: Partial<ReviewNote> = {}): ReviewNote => ({
  id: 'n1',
  ...REF,
  path: 'a.md',
  side: 'new',
  startLine: 2,
  endLine: 2,
  excerpt: 'TWO',
  text: 'lower case',
  state: 'draft',
  createdAt: 1,
  ...over,
})

test('메모를 단 코드와 지금 줄이 다르면 옮기지 않고 알린다', async () => {
  const { fake } = await open()
  act(() => fake.emit({ v: 1, type: 'notes.changed', notes: [note(), note({ id: 'n2', excerpt: 'gone' })] }))
  const [fits, moved] = ['n1', 'n2'].map((id) => document.querySelector(`[data-note="${id}"]`)!)
  expect(fits!.textContent).not.toContain('different code')
  expect(moved!.textContent).toContain('different code')
  expect(moved!.textContent).toContain('gone')
})

test('보낼 글을 고쳐 열린 채팅에 보내고, 받은 뒤 대화를 연다', async () => {
  const { fake, store } = await open()
  act(() => fake.emit({ v: 1, type: 'notes.changed', notes: [note(), note({ id: 'n2', path: 'b.md' })] }))
  expect(screen.getByText('Unsent notes: 2')).toBeTruthy()
  fireEvent.click(button('Send to agent'))
  const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' })
  expect(box.value).toContain('1. a.md line 2\n```\nTWO\n```\nlower case')
  expect(box.value).toContain('2. b.md')
  fireEvent.change(box, { target: { value: 'please fix' } })
  fireEvent.click(button('Send'))
  await flush()
  expect(fake.review.sent).toEqual([
    {
      hostId: 'h1',
      worktree: 'wt-main',
      to: { sessionId: 's1' },
      text: 'please fix',
      notes: [
        { id: 'n1', text: 'lower case' },
        { id: 'n2', text: 'lower case' },
      ],
    },
  ])
  fireEvent.click(button('Open chat'))
  expect(store.get().tabs.at(-1)).toMatchObject({ kind: 'agent', sessionId: 's1' })
})

test('보냈는지 모르면 그렇게 알리고 자동으로 다시 보내지 않는다', async () => {
  const { fake } = await open()
  act(() => fake.emit({ v: 1, type: 'notes.changed', notes: [note()] }))
  fireEvent.click(button('Send to agent'))
  fireEvent.change(screen.getByRole('combobox', { name: 'Send to' }), { target: { value: 'a:codex' } })
  fake.review.fail = new ApiFailure({ code: 'outcome_unknown', message: 'closed' })
  fireEvent.click(button('Send'))
  await flush()
  expect(fake.review.sent.map((s) => s.to)).toEqual([{ agent: 'codex' }])
  expect(screen.getByRole('alert').textContent).toContain('Could not confirm')
  fake.review.fail = new ApiFailure({ code: 'orca_error', message: 'busy' })
  fireEvent.click(button('Send'))
  await flush()
  expect(screen.getByRole('alert').textContent).toBe('Could not send. busy')
})

test('고른 채팅이 닫히면 다른 채팅으로 바꾸지 않는다', async () => {
  const { fake, agents } = await open()
  act(() => fake.emit({ v: 1, type: 'notes.changed', notes: [note()] }))
  fireEvent.click(button('Send to agent'))
  const to = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Send to' })
  fireEvent.change(to, { target: { value: 's:s1' } })
  agents([summary({ sessionId: 's2', title: 'Other' })])
  expect(to.value).toBe('')
  expect(button('Send').disabled).toBe(true)
})

test('코드에 든 울타리가 글을 끊지 못한다', () => {
  expect(fenced('a\n```\nb')).toBe('````\na\n```\nb\n````')
  const t = (k: string, v?: object) => `${k}${JSON.stringify(v ?? {})}`
  expect(noteMessage(t as never, [note({ side: 'old' })])).toContain('note.oldLines')
})
