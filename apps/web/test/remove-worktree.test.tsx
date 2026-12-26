import type { RemovalCheck } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { App } from '../src/App.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { RemoveWorktreeDialog } from '../src/worktree/RemoveWorktreeDialog.js'
import { connectedHost, fakeClient, safeRemoval, sampleTree } from './fake-client.js'

const noop = () => undefined
const NAME = 'feat/desktop-tabs'
const ref = { hostId: 'h1', worktreeId: 'wt-tabs' }
const button = (n: string) => screen.getByRole<HTMLButtonElement>('button', { name: n })
const typed = () => screen.getByRole<HTMLInputElement>('textbox', { name: /Type the name/ })
const type = (value: string) => fireEvent.change(typed(), { target: { value } })
const notices = (store: { get(): { notices: { message: string }[] } }) => store.get().notices.map((n) => n.message)

/** A screen with agent, file and terminal tabs of the worktree to remove, plus tabs of another worktree. */
async function dialog(check: Partial<RemovalCheck> = {}) {
  const [repo] = sampleTree
  const trees = {
    h1: [
      {
        ...repo!,
        worktrees: repo!.worktrees.map((w) => (w.isMain ? w : { ...w, terminals: [{ id: 'term-2', title: 'zsh' }] })),
      },
    ],
  }
  const fake = fakeClient({ hosts: [connectedHost()], trees })
  fake.worktrees.check = { ...safeRemoval, ...check }
  const store = createPitterStore(fake.client)
  store.start()
  await act(() => store.refreshTree('h1'))
  store.startAgent(ref, 'claude')
  store.openFile(ref, 'a.md')
  store.attachTerminal('h1', 'term-2', 'zsh')
  store.attachTerminal('h1', 'term-1', 'zsh')
  store.selectWorktree(ref)
  const onClose = vi.fn()
  const view = render(
    <I18nProvider lang="en">
      <RemoveWorktreeDialog store={store} at={{ ...ref, name: NAME }} onClose={onClose} />
    </I18nProvider>,
  )
  await waitFor(() => expect(screen.queryByText(/Checking what/)).toBeNull())
  const gone = () => {
    fake.state.trees = { h1: [{ ...repo!, worktrees: repo!.worktrees.filter((w) => w.isMain) }] }
  }
  return { fake, store, onClose, gone, ...view }
}

test('with nothing to lose, removes after one confirmation; focus starts on Cancel', async () => {
  const { fake, store, onClose } = await dialog()
  expect(document.activeElement).toBe(button('Cancel'))
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(button('Delete'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(fake.worktrees.removals).toEqual([{ worktree: 'wt-tabs', token: 'seen', deleteBranch: false, force: false }])
  // Only that worktree's tabs close.
  expect(store.get().tabs.map((t) => t.kind === 'terminal' && t.panes[0]!.terminalId)).toEqual(['term-1'])
  expect(store.get().selectedWorktree).toBeUndefined()
  expect(notices(store)).toEqual([])
})

test('shows what will be lost and requires typing the exact name to remove', async () => {
  const { fake, onClose } = await dialog({
    changes: 3,
    localOnly: { count: 9, samples: ['.env'], complete: false },
    sessions: 1,
    terminals: 2,
  })
  expect(screen.getByText('3 uncommitted files will be lost')).toBeTruthy()
  expect(screen.getByText('9 files that exist only here will be lost')).toBeTruthy()
  expect(screen.getByText('.env …')).toBeTruthy()
  expect(screen.getByText("We couldn't check every file that may be lost")).toBeTruthy()
  expect(screen.getByText('1 open agent sessions and 2 terminals will also close.')).toBeTruthy()
  expect(button('Delete').disabled).toBe(true)
  type('feat/desktop')
  expect(button('Delete').disabled).toBe(true)
  type(NAME)
  fireEvent.click(button('Delete'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(fake.worktrees.removals).toMatchObject([{ force: true }])
})

test('deleting the branch too starts off, and when on also asks to confirm unpushed commits', async () => {
  const { fake, store, onClose } = await dialog({ unpushed: null })
  const box = screen.getByRole<HTMLInputElement>('checkbox')
  expect(box.checked).toBe(false)
  expect(button('Delete').disabled).toBe(false)
  expect(screen.getByText(`The branch ${NAME} and its commits stay.`)).toBeTruthy()
  fireEvent.click(box)
  expect(screen.getByText('This branch has never been pushed')).toBeTruthy()
  expect(button('Delete').disabled).toBe(true)
  type(NAME)
  fireEvent.click(button('Delete'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(fake.worktrees.removals).toMatchObject([{ deleteBranch: true, force: true }])
  // The fake server answers that it kept the branch.
  expect(notices(store)).toEqual([`The worktree was deleted, but the branch ${NAME} is still there.`])
})

test('if it changed meanwhile, shows the new state and clears the typed name', async () => {
  const { fake, store, onClose } = await dialog({ changes: 1 })
  fake.worktrees.remove = async () => ({ state: 'changed', check: { ...safeRemoval, changes: 2, token: 'new' } })
  type(NAME)
  fireEvent.click(button('Delete'))
  await screen.findByText('Something changed. Please review it again.')
  expect(screen.getByText('2 uncommitted files will be lost')).toBeTruthy()
  expect(typed().value).toBe('')
  expect(button('Delete').disabled).toBe(true)
  expect(onClose).not.toHaveBeenCalled()
  expect(store.get().tabs).toHaveLength(4)
  fake.worktrees.remove = async () => ({ state: 'removed', branch: 'kept', scriptSkipped: false })
  type(NAME)
  fireEvent.click(button('Delete'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(fake.worktrees.removals.map((r) => r.token)).toEqual(['seen', 'new'])
})

test('does not say it was removed while the device is still removing it', async () => {
  const { fake, store, onClose } = await dialog()
  fake.worktrees.remove = async () => ({ state: 'removing', branch: 'unknown', scriptSkipped: true })
  fireEvent.click(button('Delete'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(notices(store)).toEqual([`orca is still deleting ${NAME}.`, "The repository's cleanup script didn't run."])
})

test('when refused, shows the reason and leaves the tabs', async () => {
  const { fake, store, onClose } = await dialog()
  let refuse: (e: Error) => void = noop
  fake.worktrees.remove = () => new Promise((_ok, no) => (refuse = no))
  fireEvent.click(button('Delete'))
  // While removing, the Git and file panels do not read the disappearing folder.
  await waitFor(() => expect(store.get().selectedWorktree).toBeUndefined())
  refuse(new ApiFailure({ code: 'orca_error', message: 'busy terminal' }))
  await screen.findByText('busy terminal')
  expect(onClose).not.toHaveBeenCalled()
  expect(store.get().tabs).toHaveLength(4)
  expect(store.get().selectedWorktree).toEqual(ref)
})

test('when the answer is lost, it was removed if gone from the list; otherwise asks to check again', async () => {
  const { fake, store, onClose, gone } = await dialog()
  fake.worktrees.remove = () => Promise.reject(new ApiFailure({ code: 'outcome_unknown', message: 'x' }))
  fireEvent.click(button('Delete'))
  await screen.findByText(/still in the list/)
  expect(store.get().tabs).toHaveLength(4)
  gone()
  fireEvent.click(button('Delete'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(store.get().tabs).toHaveLength(1)
})

test('if the state cannot be read, it cannot be removed and can be checked again', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  const read = vi
    .spyOn(fake.client.worktrees, 'checkRemoval')
    .mockRejectedValueOnce(new ApiFailure({ code: 'orca_error', message: 'offline' }))
  render(
    <I18nProvider lang="en">
      <RemoveWorktreeDialog store={store} at={{ ...ref, name: NAME }} onClose={noop} />
    </I18nProvider>,
  )
  await screen.findByText('offline')
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  fireEvent.click(button('Check again'))
  await waitFor(() => expect(button('Delete').disabled).toBe(false))
  expect(screen.queryByText('offline')).toBeNull()
  expect(read).toHaveBeenCalledTimes(2)
})

test.each(['wide screen', 'phone'])('%s: the main worktree has no remove', async (where) => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  const phone = where === 'phone'
  render(
    <I18nProvider lang="en">
      {phone ? (
        <MobileApp store={store} who={undefined} lang="en" onLang={noop} renderTab={() => null} />
      ) : (
        <App store={store} version="1" />
      )}
    </I18nProvider>,
  )
  if (phone) fireEvent.click(screen.getByRole('button', { name: 'Spaces' }))
  fireEvent.contextMenu(await screen.findByText('main'))
  expect(screen.queryByText('Delete worktree')).toBeNull()
  fireEvent.contextMenu(screen.getByText(NAME))
  if (!phone) fireEvent.click(screen.getByRole('menuitem', { name: 'Delete worktree' }))
  expect(await screen.findByRole('dialog', { name: 'Delete worktree' })).toBeTruthy()
  await waitFor(() => expect(button('Delete').disabled).toBe(false))
})
