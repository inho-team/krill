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
        displayName: '폴더 이름',
        terminals: [
          { id: 'krill:s1', title: 'PowerShell' },
          { id: 'krill:s2', title: '끝난 셸', ended: true },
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

test('출력이 빠졌으면 알리고, 닫으면 다시 붙어도 그 탭에서는 뜨지 않는다', async () => {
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
  // 탭을 새로 열면 다시 알린다.
  act(() => store.closeTab(store.get().tabs[0]!.id))
  store.connectPane(ref, { cols: 80, rows: 24 }, sink)
  act(() => fake.emit(snapshot({ gap: true })))
  expect(screen.getByText('Some output may be missing')).toBeTruthy()
})

test('스냅샷의 크기와, 서버가 질의에 답하는지를 화면에 알려 준다', async () => {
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

test('데몬과 끊긴 Pitter 터미널은 이유를 알리고, orca 터미널에는 뜨지 않는다', async () => {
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

test('데스크톱 목록: Pitter 묶음에는 워크트리 줄과 새 터미널 단추가 없고, 끝난 터미널도 연다', () => {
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
  expect(screen.queryByText('폴더 이름')).toBeNull()
  expect(screen.getAllByRole('button', { name: 'New terminal' })).toHaveLength(2)
  const ended = screen.getByText('끝난 셸').closest('button')!
  expect(ended.dataset.ended).toBe('true')
  expect(ended.title).toBe('This terminal has ended')
  expect(screen.getByText('PowerShell').closest('button')!.dataset.ended).toBeUndefined()
  fireEvent.click(ended)
  expect(onOpen).toHaveBeenCalledWith('h1', 'krill:s2', '끝난 셸')
})

test('폰 목록도 같고, Pitter 묶음의 터미널을 열어도 워크트리를 고르지 않는다', async () => {
  const { store } = await setup()
  render(
    <I18nProvider lang="en">
      <SpacesScreen store={store} onOpen={() => undefined} onNewTab={() => undefined} onSettings={() => undefined} />
    </I18nProvider>,
  )
  expect(screen.getByText('Pitter terminals')).toBeTruthy()
  expect(screen.queryByText('폴더 이름')).toBeNull()
  expect(screen.getAllByRole('button', { name: 'New tab' })).toHaveLength(2)
  const ended = screen.getByText('끝난 셸').closest('button')!
  expect(ended.dataset.ended).toBe('true')
  fireEvent.click(ended)
  expect(store.get().tabs[0]).toMatchObject({ panes: [{ terminalId: 'krill:s2' }] })
  expect(store.get().selectedWorktree).toBeUndefined()
})

test('orca가 끊긴 기기도 데몬이 붙어 있으면 목록을 읽는다', async () => {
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

test('폰의 Git 화면에서 고르는 워크트리에 Pitter 터미널 묶음은 나오지 않는다', async () => {
  const { store } = await setup()
  render(
    <I18nProvider lang="en">
      <ChangesScreen store={store} onBack={() => {}} />
    </I18nProvider>,
  )
  expect(screen.getAllByRole('button', { name: / \/ / }).length).toBeGreaterThan(0)
  expect(screen.queryByRole('button', { name: /폴더 이름/ })).toBeNull()
})

test('팀 기본 공간 같은 선택 목록에는 실제 워크트리만 나온다', () => {
  const trees = { h1: tree }
  expect(worktreeOptions([connectedHost()], trees).map((w) => w.worktreeId)).toEqual(
    sampleTree.flatMap((r) => r.worktrees.map((w) => w.id)),
  )
})
