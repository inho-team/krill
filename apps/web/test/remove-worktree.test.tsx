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

/** 지울 워크트리의 에이전트·파일·터미널 탭과 다른 워크트리의 탭이 열린 화면. */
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

test('잃을 것이 없으면 한 번 확인하고 지운다. 초점은 취소에서 시작한다', async () => {
  const { fake, store, onClose } = await dialog()
  expect(document.activeElement).toBe(button('Cancel'))
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(button('Delete'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(fake.worktrees.removals).toEqual([{ worktree: 'wt-tabs', token: 'seen', deleteBranch: false, force: false }])
  // 그 워크트리의 탭만 닫힌다.
  expect(store.get().tabs.map((t) => t.kind === 'terminal' && t.panes[0]!.terminalId)).toEqual(['term-1'])
  expect(store.get().selectedWorktree).toBeUndefined()
  expect(notices(store)).toEqual([])
})

test('잃을 것을 보이고 이름을 정확히 입력해야 지울 수 있다', async () => {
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

test('브랜치도 지우기는 꺼진 채로 시작하고, 켜면 올리지 않은 커밋도 확인받는다', async () => {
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
  // 가짜 서버는 브랜치를 남겼다고 답한다.
  expect(notices(store)).toEqual([`The worktree was deleted, but the branch ${NAME} is still there.`])
})

test('그 사이 바뀌었으면 새 상태를 보이고 입력한 이름을 비운다', async () => {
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

test('기기가 아직 지우는 중이면 지웠다고 하지 않는다', async () => {
  const { fake, store, onClose } = await dialog()
  fake.worktrees.remove = async () => ({ state: 'removing', branch: 'unknown', scriptSkipped: true })
  fireEvent.click(button('Delete'))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(notices(store)).toEqual([`orca is still deleting ${NAME}.`, "The repository's cleanup script didn't run."])
})

test('거절당하면 이유를 보이고 탭을 그대로 둔다', async () => {
  const { fake, store, onClose } = await dialog()
  let refuse: (e: Error) => void = noop
  fake.worktrees.remove = () => new Promise((_ok, no) => (refuse = no))
  fireEvent.click(button('Delete'))
  // 지우는 동안에는 Git·파일 패널이 사라지는 폴더를 읽지 않는다.
  await waitFor(() => expect(store.get().selectedWorktree).toBeUndefined())
  refuse(new ApiFailure({ code: 'orca_error', message: 'busy terminal' }))
  await screen.findByText('busy terminal')
  expect(onClose).not.toHaveBeenCalled()
  expect(store.get().tabs).toHaveLength(4)
  expect(store.get().selectedWorktree).toEqual(ref)
})

test('답을 잃었을 때 목록에서 사라졌으면 지운 것이고, 남아 있으면 다시 확인하게 한다', async () => {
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

test('상태를 읽지 못하면 지울 수 없고 다시 확인할 수 있다', async () => {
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

test.each(['넓은 화면', '폰'])('%s: 본 워크트리에는 지우기가 없다', async (where) => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  const phone = where === '폰'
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
