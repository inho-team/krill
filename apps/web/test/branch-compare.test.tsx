import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { DiffView } from '../src/git/DiffView.js'
import { GitPanel } from '../src/git/GitPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ChangesScreen } from '../src/mobile/ChangesScreen.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const REF = { hostId: 'h1', worktreeId: 'wt-1' }
const [A, B] = ['a'.repeat(40), 'b'.repeat(40)]

async function open(fake = fakeClient()) {
  const onOpenDiff = vi.fn()
  render(
    <I18nProvider lang="en">
      <GitPanel client={fake.client} worktree={REF} notify={() => {}} onOpenDiff={onOpenDiff} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByRole('tab', { name: 'Whole branch' }))
  await flush()
  return { fake, onOpenDiff }
}

test('opens a file of the whole branch at exactly the compared commits', async () => {
  const fake = fakeClient()
  fake.git.compare = {
    state: 'ready',
    base: 'main',
    mergeBase: A,
    head: B,
    files: [{ path: 'new.md', oldPath: 'old.md', status: 'R', added: 1, removed: 2 }],
  }
  const { onOpenDiff } = await open(fake)
  expect(screen.getByText('1 files committed since main')).toBeTruthy()
  expect(screen.getByText(/uncommitted changes are not included/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'new.md' }))
  expect(onOpenDiff).toHaveBeenCalledWith('new.md', { base: 'main', mergeBase: A, head: B, oldPath: 'old.md' })
})

test('when it cannot compare, shows the reason instead of an empty list, and rereads when another base is chosen', async () => {
  const fake = fakeClient()
  fake.git.compare = { state: 'blocked', base: 'main', reason: 'no-merge-base' }
  await open(fake)
  expect(screen.getByRole('status').textContent).toContain('shares no commit with main')
  expect(screen.queryByText(/Nothing committed/)).toBeNull()
  delete fake.git.compare
  fireEvent.change(screen.getByRole('combobox', { name: 'Base' }), { target: { value: 'origin/main' } })
  await flush()
  expect(fake.reads).toContain('compare:origin/main')
  expect(screen.getByText('Nothing committed since origin/main.')).toBeTruthy()
})

test('the phone changes screen also shows the whole branch', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  fake.git.compare = {
    state: 'ready',
    base: 'main',
    mergeBase: A,
    head: B,
    files: [{ path: 'new.md', status: 'A', added: 1 }],
  }
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  const onOpened = vi.fn()
  render(
    <I18nProvider lang="en">
      <ChangesScreen store={store} onBack={() => {}} onOpened={onOpened} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByRole('tab', { name: 'Whole branch' }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'new.md' }))
  expect(store.get().tabs).toMatchObject([{ kind: 'file', path: 'new.md', diff: { base: 'main', head: B } }])
  expect(onOpened).toHaveBeenCalled()
})

test('opening the same file after more commits makes its tab show the new commits', () => {
  const store = createPitterStore(fakeClient().client)
  store.openFile(REF, 'a.md', { base: 'main', mergeBase: A, head: A })
  store.openFile(REF, 'a.md', { base: 'main', mergeBase: A, head: B })
  expect(store.get().tabs).toHaveLength(1)
  expect(store.get().tabs[0]).toMatchObject({ diff: { head: B } })
  store.openFile(REF, 'a.md', { staged: false })
  expect(store.get().tabs).toHaveLength(2)
})

test('folds unchanged lines and expands them when pressed', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `l${i}`)
  render(
    <I18nProvider lang="en">
      <DiffView original={lines.join('\n')} modified={lines.with(20, 'x').join('\n')} />
    </I18nProvider>,
  )
  expect(screen.queryByText('l2')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show 17 unchanged lines' }))
  expect(screen.getByText('l2')).toBeTruthy()
})

test('says so when only the final newline differs', () => {
  render(
    <I18nProvider lang="en">
      <DiffView original={'a\n'} modified="a" />
    </I18nProvider>,
  )
  expect(screen.getByText(/Only the line break/)).toBeTruthy()
})
