import type { HostSummary } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { App } from '../src/App.js'
import { SpacesTree } from '../src/chrome/SpacesTree.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { NewWorktreeDialog } from '../src/worktree/NewWorktreeDialog.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const noop = () => undefined
const at = { hostId: 'h1', repoId: 'repo-1', repoName: 'krill' }
const name = () => screen.getByLabelText<HTMLInputElement>('Name')
const base = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Base branch' })
const button = (n: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name: n })
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })

function rig() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  return { fake, store }
}
/** 대화상자만 연다. */
function dialog({ fake, store } = rig()) {
  const onCreated = vi.fn()
  const view = render(
    <I18nProvider lang="en">
      <NewWorktreeDialog store={store} at={at} onClose={noop} onCreated={onCreated} />
    </I18nProvider>,
  )
  return { fake, store, onCreated, ...view }
}
const filled = async (r = rig()) => {
  const d = dialog(r)
  await waitFor(() => expect(base().value).toBe('main'))
  type(name(), 'fix')
  return d
}
const unknown = () => Promise.reject(new ApiFailure({ code: 'outcome_unknown', message: 'x' }))

test('기준 브랜치를 기본값으로 채우고, 찾아서 바꾼다', async () => {
  const { fake, onCreated } = await filled()
  fireEvent.focus(base())
  type(base(), 'feat')
  const list = await screen.findByRole('listbox')
  await waitFor(() =>
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['feat/x']),
  )
  // 찾는 중에는 보이는 글과 고른 기준이 다르다.
  expect(button('Create').disabled).toBe(true)
  fireEvent.click(within(list).getByRole('option'))
  expect(base().value).toBe('feat/x')
  fireEvent.click(button('Create'))
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ hostId: 'h1', worktreeId: 'wt-new' }))
  expect(fake.worktrees.calls).toMatchObject([{ repoId: 'repo-1', name: 'fix', baseBranch: 'feat/x' }])
})

test('기본값이 없으면 고를 때까지 만들기가 꺼진다', async () => {
  const r = rig()
  r.fake.worktrees.refs = { defaultRef: null, refs: ['dev'] }
  dialog(r)
  type(name(), 'fix')
  await waitFor(() => expect(base().placeholder).toBe('Pick a base branch'))
  expect(button('Create').disabled).toBe(true)
  fireEvent.focus(base())
  fireEvent.click(await screen.findByRole('option', { name: 'dev' }))
  expect(button('Create').disabled).toBe(false)
})

test('쓸 수 없는 이름은 보내지 않는다', async () => {
  const { fake } = await filled()
  for (const bad of ['', '   ', '-f']) {
    type(name(), bad)
    expect(button('Create').disabled).toBe(true)
    fireEvent.keyDown(name(), { key: 'Enter' })
  }
  expect(screen.getByText(/can't be used/)).toBeTruthy()
  expect(fake.worktrees.calls).toEqual([])
})

test('만드는 중에는 한 번만 보내고 오래 걸리면 시간을 보인다', async () => {
  const r = rig()
  r.fake.worktrees.create = () => new Promise(noop)
  await filled(r)
  vi.useFakeTimers()
  try {
    fireEvent.click(button('Create'))
    fireEvent.click(button('Creating…'))
    fireEvent.keyDown(name(), { key: 'Enter' })
    act(() => void vi.advanceTimersByTime(4000))
    expect(button('Creating… 4s').disabled).toBe(true)
    expect(r.fake.worktrees.calls).toHaveLength(1)
  } finally {
    vi.useRealTimers()
  }
})

test('결과를 모르면 같은 요청으로 확인만 한다', async () => {
  const r = rig()
  r.fake.worktrees.create = unknown
  const { onCreated } = await filled(r)
  fireEvent.click(button('Create'))
  const check = await screen.findByRole('button', { name: 'Check if it was created' })
  expect(name().disabled).toBe(true)
  r.fake.worktrees.create = async () => ({ worktreeId: 'w', branch: 'fix', setupSkipped: false, baseChanged: false })
  fireEvent.click(check)
  await waitFor(() => expect(onCreated).toHaveBeenCalled())
  const [first, second] = r.fake.worktrees.calls
  expect(second).toEqual({ ...first, replay: true })
})

test('확인도 실패하면 새로 만들게 두지 않는다. 기록이 없을 때만 다시 만든다', async () => {
  const r = rig()
  r.fake.worktrees.create = unknown
  await filled(r)
  fireEvent.click(button('Create'))
  r.fake.worktrees.create = () => Promise.reject(new ApiFailure({ code: 'orca_error', message: 'offline' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Check if it was created' }))
  await screen.findByText('offline')
  r.fake.worktrees.create = () => Promise.reject(new ApiFailure({ code: 'request_gone', message: 'x' }))
  fireEvent.click(button('Check if it was created'))
  await screen.findByText(/no record/)
  r.fake.worktrees.create = unknown
  fireEvent.click(button('Create'))
  await screen.findByRole('button', { name: 'Check if it was created' })
  const calls = r.fake.worktrees.calls
  expect(calls.map((c) => !!c.replay)).toEqual([false, true, true, false])
  expect(calls[3]!.requestId).not.toBe(calls[0]!.requestId)
})

test('준비 스크립트를 건너뛰었거나 기준이 바뀌었으면 알린다', async () => {
  const r = rig()
  r.fake.worktrees.create = async () => ({ worktreeId: 'w', branch: 'fix', setupSkipped: true, baseChanged: true })
  const { onCreated } = await filled(r)
  fireEvent.click(button('Create'))
  await waitFor(() => expect(onCreated).toHaveBeenCalled())
  expect(r.store.get().notices.map((n) => n.message)).toEqual([
    expect.stringContaining("setup script didn't run"),
    expect.stringContaining('instead of main'),
  ])
})

test('창을 닫은 뒤 실패하면 알림으로 알린다', async () => {
  const r = rig()
  let fail: (e: Error) => void = noop
  r.fake.worktrees.create = () => new Promise((_ok, no) => (fail = no))
  const { unmount, onCreated } = await filled(r)
  fireEvent.click(button('Create'))
  unmount()
  await act(async () => fail(new ApiFailure({ code: 'orca_error', message: 'branch exists' })))
  expect(r.store.get().notices.map((n) => n.message)).toEqual(['branch exists'])
  expect(onCreated).not.toHaveBeenCalled()
})

test('연결이 끊긴 기기의 저장소에는 단추가 꺼진다', () => {
  const show = (state: HostSummary['state']) => (
    <I18nProvider lang="en">
      <SpacesTree
        hosts={[connectedHost({ state })]}
        trees={{ h1: sampleTree }}
        selected={undefined}
        onSelectWorktree={noop}
        onOpenTerminal={noop}
        onNewTerminal={noop}
        onNewWorktree={noop}
      />
    </I18nProvider>
  )
  const { rerender } = render(show('connected'))
  expect(button('New worktree in krill').disabled).toBe(false)
  rerender(show('disconnected'))
  expect(button('New worktree in krill').disabled).toBe(true)
})

test.each(['넓은 화면', '폰'])('%s: 만들면 그 워크트리를 고르고 새 탭 메뉴를 연다', async (where) => {
  const { fake, store } = rig()
  render(
    <I18nProvider lang="en">
      {where === '폰' ? (
        <MobileApp store={store} who={undefined} lang="en" onLang={noop} renderTab={() => null} />
      ) : (
        <App store={store} version="1" />
      )}
    </I18nProvider>,
  )
  if (where === '폰') fireEvent.click(screen.getByRole('button', { name: 'Spaces' }))
  fireEvent.click(await screen.findByRole('button', { name: 'New worktree in krill' }))
  await waitFor(() => expect(base().value).toBe('main'))
  type(name(), 'fix')
  fireEvent.click(button('Create'))
  await screen.findByText('Start agent')
  expect(screen.queryByLabelText('Name')).toBeNull()
  expect(store.get().selectedWorktree).toEqual({ hostId: 'h1', worktreeId: 'wt-new' })
  expect(fake.worktrees.calls).toHaveLength(1)
})
