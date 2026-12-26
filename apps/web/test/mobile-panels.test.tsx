import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { connectedHost, fakeClient, sampleStatus, sampleTree } from './fake-client.js'

// Used to decide on phone notifications (whether it is a home screen app). Absent in jsdom.
beforeEach(() => void vi.stubGlobal('matchMedia', () => ({ matches: false })))
afterEach(() => void vi.unstubAllGlobals())

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await flush()
}

/** Opens the phone app and goes to the Spaces screen. */
async function rig(pick = true) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <MobileApp
        store={store}
        who={{ kind: 'device' }}
        lang="en"
        onLang={() => {}}
        renderTab={(tab) => <div>body:{tab.kind}</div>}
      />
    </I18nProvider>,
  )
  await flush()
  if (pick) act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await press('Spaces')
  return { fake, store }
}

test('files: expanding a folder and pressing a file opens a file tab and goes to the session screen', async () => {
  const { store } = await rig()
  await press('Files')
  expect(screen.getByRole('heading', { name: 'Files' })).toBeTruthy()
  fireEvent.click(screen.getByText('docs'))
  await flush()
  fireEvent.click(screen.getByText('a.md'))
  await flush()
  expect(store.get().tabs[0]).toMatchObject({ kind: 'file', path: 'docs/a.md', worktreeId: 'wt-main' })
  expect(screen.getByText('body:file')).toBeTruthy()
})

test('without a selected worktree, the list to choose from comes first', async () => {
  const { store } = await rig(false)
  await press('Files')
  expect(store.get().selectedWorktree).toBeUndefined()
  await press('MacBook / main')
  expect(screen.getByText('README.md')).toBeTruthy()
  // Presses the name in the header to switch to another worktree.
  await press(/MacBook \/ main ⌄/)
  await press('MacBook / feat/desktop-tabs')
  expect(store.get().selectedWorktree).toEqual({ hostId: 'h1', worktreeId: 'wt-tabs' })
})

test('all Git features: switches the branch', async () => {
  const { fake } = await rig()
  await press(/^Git/)
  await press('All Git actions')
  await press(/^Check out branch/)
  fireEvent.click(screen.getByRole('menuitem', { name: /feat\/x/ }))
  await flush()
  expect(fake.gitCalls.at(-1)!.action).toEqual({ op: 'switch', name: 'feat/x', kind: 'local' })
})

test('stages a single file and runs Commit & push', async () => {
  const { fake } = await rig()
  fake.git.status = sampleStatus({
    changes: [
      { path: 'a.ts', status: 'M', area: 'unstaged' },
      { path: 'b.ts', status: 'M', area: 'unstaged' },
    ],
  })
  await press(/^Git/)
  await press('All Git actions')
  fireEvent.click(screen.getByRole('checkbox', { name: 'a.ts' }))
  await flush()
  expect(fake.gitCalls.at(-1)!.action).toEqual({ op: 'stage', paths: ['a.ts'] })
  fake.git.status = sampleStatus({
    changes: [
      { path: 'a.ts', status: 'M', area: 'staged' },
      { path: 'b.ts', status: 'M', area: 'unstaged' },
    ],
  })
  // The screen rereads the state after every action.
  await press('Fetch')
  fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'one file' } })
  await press(/Commit & push/i)
  expect(fake.gitCalls.map((c) => c.action).slice(-1)).toEqual([{ op: 'commit', message: 'one file', push: true }])
  expect(fake.gitCalls.filter((c) => c.action.op === 'stage')).toHaveLength(1)
})

test('back goes to Spaces from files and to Changes from Git', async () => {
  await rig()
  await press('Files')
  await press('Back')
  expect(screen.getByRole('heading', { name: 'Spaces' })).toBeTruthy()
  await press(/^Git/)
  await press('All Git actions')
  await press('Back')
  expect(screen.getByRole('heading', { name: 'Changes' })).toBeTruthy()
})
