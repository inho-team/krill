import { act, fireEvent, render, screen } from '@testing-library/react'
import type { HostSummary, TreeRepo } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { createPitterStore, worktreeOptions } from '../src/api/store.js'
import { SpacesTree } from '../src/chrome/SpacesTree.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ChangesScreen } from '../src/mobile/ChangesScreen.js'
import { SpacesScreen } from '../src/mobile/SpacesScreen.js'
import { DaemonBanner, GapBanner } from '../src/terminal/GapBanner.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const ref = { hostId: 'h1', terminalId: 'krill:s1' }
const sink = { reset: () => {}, write: () => {}, ended: () => {} }
const tree: TreeRepo[] = [
  ...sampleTree,
  {
    id: 'krill',
    name: 'krill',
    kind: 'krill',
    worktrees: [
      {
        id: 'krill:C:\\p',
        branch: '',
        isMain: false,
        displayName: 'Folder name',
        terminals: [
          { id: 'krill:s1', title: 'PowerShell' },
          { id: 'krill:s2', title: 'Ended shell', ended: true },
        ],
      },
    ],
  },
]

async function setup(host: Partial<HostSummary> = {}) {
  const fake = fakeClient({ hosts: [connectedHost(host)], trees: { h1: tree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  return { fake, store }
}
const snapshot = (over: object = {}) =>
  ({ v: 1, type: 'terminal.snapshot', ...ref, serialized: '', cols: 80, rows: 24, ...over }) as const

test('reports missed output, and once closed it does not appear again in that tab after reattaching', async () => {
  const { fake, store } = await setup()
  store.attachTerminal('h1', 'krill:s1', 'PowerShell')
  store.connectPane(ref, { cols: 80, rows: 24 }, sink)
  render(
    <I18nProvider lang="en">
      <GapBanner store={store} {...ref} />
    </I18nProvider>,
  )
  act(() => fake.emit(snapshot()))
  expect(screen.queryByText('Some output may be missing')).toBeNull()
  act(() => fake.emit(snapshot({ gap: true })))
  expect(screen.getByText('Some output may be missing')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  act(() => fake.emit(snapshot({ gap: true })))
  expect(screen.queryByText('Some output may be missing')).toBeNull()
  // Opening the tab anew reports it again.
  act(() => store.closeTab(store.get().tabs[0]!.id))
  store.connectPane(ref, { cols: 80, rows: 24 }, sink)
  act(() => fake.emit(snapshot({ gap: true })))
  expect(screen.getByText('Some output may be missing')).toBeTruthy()
})

test('tells the screen the snapshot size and whether the server answers queries', async () => {
  const { fake, store } = await setup()
  const got: object[] = []
  store.connectPane(ref, { cols: 80, rows: 24 }, { ...sink, snapshot: (info) => got.push(info) })
  fake.emit(snapshot({ answered: true, cols: 48, rows: 16 }))
  fake.emit(snapshot())
  expect(got).toEqual([
    { answered: true, cols: 48, rows: 16 },
    { answered: false, cols: 80, rows: 24 },
  ])
})

test('a Pitter terminal cut off from the daemon gives the reason, and orca terminals show nothing', async () => {
  const { fake, store } = await setup({ daemon: { state: 'disconnected', reason: 'unreachable' } })
  render(
    <I18nProvider lang="en">
      <DaemonBanner store={store} {...ref} />
      <DaemonBanner store={store} hostId="h1" terminalId="term-1" />
    </I18nProvider>,
  )
  expect(screen.getAllByText(/Lost connection to the Pitter daemon/)).toHaveLength(1)
  const emit = (daemon: HostSummary['daemon']) =>
    act(() => fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost({ daemon })] }))
  emit({ state: 'disconnected', reason: 'unauthorized' })
  expect(screen.getByText(/no longer accepts this computer/)).toBeTruthy()
  emit({ state: 'connected' })
  expect(screen.queryByText(/Pitter daemon/)).toBeNull()
})

test('desktop list: the Pitter group has no worktree row or new terminal button, and ended terminals open too', () => {
  const onOpen = vi.fn()
  render(
    <I18nProvider lang="en">
      <SpacesTree
        hosts={[connectedHost()]}
        trees={{ h1: tree }}
        selected={undefined}
        onSelectWorktree={() => undefined}
        onOpenTerminal={onOpen}
        onNewTerminal={() => undefined}
      />
    </I18nProvider>,
  )
  expect(screen.getByText('Pitter terminals')).toBeTruthy()
  expect(screen.queryByText('Folder name')).toBeNull()
  expect(screen.getAllByRole('button', { name: 'New terminal' })).toHaveLength(2)
  const ended = screen.getByText('Ended shell').closest('button')!
  expect(ended.dataset.ended).toBe('true')
  expect(ended.title).toBe('This terminal has ended')
  expect(screen.getByText('PowerShell').closest('button')!.dataset.ended).toBeUndefined()
  fireEvent.click(ended)
  expect(onOpen).toHaveBeenCalledWith('h1', 'krill:s2', 'Ended shell')
})

test('the phone list is the same, and opening a terminal in the Pitter group selects no worktree', async () => {
  const { store } = await setup()
  render(
    <I18nProvider lang="en">
      <SpacesScreen store={store} onOpen={() => undefined} onNewTab={() => undefined} onSettings={() => undefined} />
    </I18nProvider>,
  )
  expect(screen.getByText('Pitter terminals')).toBeTruthy()
  expect(screen.queryByText('Folder name')).toBeNull()
  expect(screen.getAllByRole('button', { name: 'New tab' })).toHaveLength(2)
  const ended = screen.getByText('Ended shell').closest('button')!
  expect(ended.dataset.ended).toBe('true')
  fireEvent.click(ended)
  expect(store.get().tabs[0]).toMatchObject({ panes: [{ terminalId: 'krill:s2' }] })
  expect(store.get().selectedWorktree).toBeUndefined()
})

test('a device without orca still has its list read while the daemon is attached', async () => {
  const down = { state: 'disconnected' } as const
  const { fake } = await setup(down)
  expect(fake.treeCalls).toEqual([])
  const emit = (over: Partial<HostSummary>) =>
    fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost({ ...down, ...over })] })
  emit({ daemon: { state: 'connecting' } })
  expect(fake.treeCalls).toEqual([])
  emit({ daemon: { state: 'connected' } })
  expect(fake.treeCalls).toEqual(['h1'])
  emit({ daemon: { state: 'connected' }, retryAt: 1 })
  expect(fake.treeCalls).toEqual(['h1'])
  emit({ daemon: { state: 'connected' }, state: 'connected' })
  expect(fake.treeCalls).toEqual(['h1', 'h1'])
  const again = await setup({ ...down, daemon: { state: 'connected' } })
  expect(again.fake.treeCalls).toEqual(['h1'])
})

test('the worktree choices in the phone Git screen do not include the Pitter terminal group', async () => {
  const { store } = await setup()
  render(
    <I18nProvider lang="en">
      <ChangesScreen store={store} onBack={() => {}} />
    </I18nProvider>,
  )
  expect(screen.getAllByRole('button', { name: / \/ / }).length).toBeGreaterThan(0)
  expect(screen.queryByRole('button', { name: /Folder name/ })).toBeNull()
})

test('choice lists such as the default space of a team contain only real worktrees', () => {
  const trees = { h1: tree }
  expect(worktreeOptions([connectedHost()], trees).map((w) => w.worktreeId)).toEqual(
    sampleTree.flatMap((r) => r.worktrees.map((w) => w.id)),
  )
})
