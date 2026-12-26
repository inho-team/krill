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
/** Opens only the dialog. */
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

test('fills in the default base branch, and search changes it', async () => {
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
  // While searching, the visible text differs from the chosen base.
  expect(button('Create').disabled).toBe(true)
  fireEvent.click(within(list).getByRole('option'))
  expect(base().value).toBe('feat/x')
  fireEvent.click(button('Create'))
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ hostId: 'h1', worktreeId: 'wt-new' }))
  expect(fake.worktrees.calls).toMatchObject([{ repoId: 'repo-1', name: 'fix', baseBranch: 'feat/x' }])
})

test('without a default, create stays off until one is chosen', async () => {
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

test('does not send an unusable name', async () => {
  const { fake } = await filled()
  for (const bad of ['', '   ', '-f']) {
    type(name(), bad)
    expect(button('Create').disabled).toBe(true)
    fireEvent.keyDown(name(), { key: 'Enter' })
  }
  expect(screen.getByText(/can't be used/)).toBeTruthy()
  expect(fake.worktrees.calls).toEqual([])
})

test('sends only once while creating, and shows the time if it takes long', async () => {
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

test('when the result is unknown, only checks with the same request', async () => {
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

test('if the check fails too, does not allow creating anew; creates again only when there is no record', async () => {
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

test('says so when the setup script was skipped or the base changed', async () => {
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

test('a failure after the dialog closed is reported with a notice', async () => {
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

test('the button is off for repositories on a disconnected device', () => {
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

test.each(['wide screen', 'phone'])('%s: creating selects that worktree and opens the new tab menu', async (where) => {
  const { fake, store } = rig()
  render(
    <I18nProvider lang="en">
      {where === 'phone' ? (
        <MobileApp store={store} who={undefined} lang="en" onLang={noop} renderTab={() => null} />
      ) : (
        <App store={store} version="1" />
      )}
    </I18nProvider>,
  )
  if (where === 'phone') fireEvent.click(screen.getByRole('button', { name: 'Spaces' }))
  fireEvent.click(await screen.findByRole('button', { name: 'New worktree in krill' }))
  await waitFor(() => expect(base().value).toBe('main'))
  type(name(), 'fix')
  fireEvent.click(button('Create'))
  await screen.findByText('Start agent')
  expect(screen.queryByLabelText('Name')).toBeNull()
  expect(store.get().selectedWorktree).toEqual({ hostId: 'h1', worktreeId: 'wt-new' })
  expect(fake.worktrees.calls).toHaveLength(1)
})
