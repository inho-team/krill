import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { PairScreen } from '../src/mobile/PairScreen.js'
import { SessionScreen } from '../src/mobile/SessionScreen.js'
import { ShortcutKeys, useKeyLatch } from '../src/mobile/ShortcutKeys.js'
import { SpacesScreen } from '../src/mobile/SpacesScreen.js'
import { ChangesScreen } from '../src/mobile/ChangesScreen.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

async function setup() {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  act(() =>
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention', title: 'Fix the build' })],
      available: ['claude'],
    }),
  )
  return { fake, store }
}

test('spaces screen lists worktrees with sessions', async () => {
  const { store } = await setup()
  const onOpen = vi.fn()
  render(
    <I18nProvider lang="en">
      <SpacesScreen store={store} onOpen={onOpen} onNewTab={() => {}} onSettings={() => {}} />
    </I18nProvider>,
  )
  expect(screen.getByRole('heading', { name: 'Spaces' })).toBeTruthy()
  expect(screen.getByText('krill')).toBeTruthy()
  expect(screen.getByText('feat/desktop-tabs')).toBeTruthy()
  // Shown in two places: the needs-attention group and under the worktree.
  expect(screen.getAllByText('Fix the build')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: /zsh/ }))
  expect(store.get().tabs[0]).toMatchObject({ kind: 'terminal', panes: [{ terminalId: 'term-1' }] })
  expect(onOpen).toHaveBeenCalled()
  fireEvent.click(screen.getAllByRole('button', { name: /Fix the build/ })[0]!)
  expect(store.get().tabs[1]).toMatchObject({ kind: 'agent', sessionId: 's1' })
})

test('spaces screen says which computer is offline and when there is none', async () => {
  const { store } = await setup()
  const view = (hosts: ReturnType<typeof store.get>['hosts']) => {
    const s = { ...store, get: () => ({ ...store.get(), hosts }) }
    const r = render(
      <I18nProvider lang="en">
        <SpacesScreen store={s} onOpen={() => {}} onNewTab={() => {}} onSettings={() => {}} />
      </I18nProvider>,
    )
    const text = r.container.textContent
    r.unmount()
    return text
  }
  const hosts = store.get().hosts
  expect(view(hosts)).not.toContain('Disconnected')
  expect(view(hosts.map((h) => ({ ...h, state: 'disconnected' as const })))).toContain('Disconnected')
  expect(view([])).toContain('No computers are connected')
})

test('session screen tab strip switches tabs', async () => {
  const { store } = await setup()
  act(() => {
    store.attachTerminal('h1', 'term-1', 'zsh')
    store.attachAgent('h1', 's1')
  })
  const onBack = vi.fn()
  render(
    <I18nProvider lang="en">
      <SessionScreen store={store} onBack={onBack} renderTab={(tab) => <div>body:{tab.id}</div>} onNewTab={() => {}} />
    </I18nProvider>,
  )
  const tabs = screen.getAllByRole('tab')
  expect(tabs).toHaveLength(2)
  expect(tabs[1]!.getAttribute('aria-selected')).toBe('true')
  // The subtitle is device / worktree.
  expect(screen.getByText('MacBook / main')).toBeTruthy()
  fireEvent.click(tabs[0]!)
  expect(store.get().activeTabId).toBe(store.get().tabs[0]!.id)
  expect(screen.getAllByRole('tab')[0]!.getAttribute('aria-selected')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(onBack).toHaveBeenCalled()
})

test('shortcut keys send escape and ctrl sequences', () => {
  const sent: string[] = []
  function Harness() {
    const latch = useKeyLatch()
    return (
      <>
        <ShortcutKeys latch={latch} onSend={(d) => sent.push(d)} />
        <button onClick={() => sent.push(latch.apply('c'))}>type-c</button>
        <button onClick={() => latch.apply('')}>empty</button>
      </>
    )
  }
  render(
    <I18nProvider lang="en">
      <Harness />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'esc' }))
  fireEvent.click(screen.getByRole('button', { name: 'ctrl' }))
  expect(screen.getByRole('button', { name: 'ctrl' }).getAttribute('aria-pressed')).toBe('true')
  // Empty text does not release a latched ctrl.
  fireEvent.click(screen.getByRole('button', { name: 'empty' }))
  fireEvent.click(screen.getByRole('button', { name: 'type-c' }))
  // ctrl latches only once.
  fireEvent.click(screen.getByRole('button', { name: 'type-c' }))
  fireEvent.click(screen.getByRole('button', { name: 'alt' }))
  fireEvent.click(screen.getByRole('button', { name: 'type-c' }))
  fireEvent.click(screen.getByRole('button', { name: '↑' }))
  fireEvent.click(screen.getByRole('button', { name: 'tab' }))
  fireEvent.click(screen.getByRole('button', { name: '⏎' }))
  expect(sent).toEqual(['\x1b', '\x03', 'c', '\x1bc', '\x1b[A', '\t', '\r'])
})

test('pair screen claims code and enters app', async () => {
  const claim = vi.fn(async () => ({ kind: 'device' as const, deviceName: 'iPhone' }))
  const onDone = vi.fn()
  render(
    <I18nProvider lang="en">
      <PairScreen code="ABCD2345" claim={claim} onDone={onDone} />
    </I18nProvider>,
  )
  expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('ABCD2345')
  fireEvent.change(screen.getByLabelText('Name of this phone'), { target: { value: 'iPhone' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add this phone' }))
  await flush()
  expect(claim).toHaveBeenCalledWith('ABCD2345', 'iPhone')
  expect(onDone).toHaveBeenCalledWith({ kind: 'device', deviceName: 'iPhone' })
})

test('spaces header git button shows change count and opens changes', async () => {
  const { store } = await setup()
  const onGit = vi.fn()
  render(
    <I18nProvider lang="en">
      <SpacesScreen
        store={store}
        onOpen={() => {}}
        onNewTab={() => {}}
        onSettings={() => {}}
        gitChanges={2}
        onGit={onGit}
      />
    </I18nProvider>,
  )
  const b = screen.getByRole('button', { name: 'Git · 2 changes' })
  expect(b.textContent).toContain('2')
  fireEvent.click(b)
  expect(onGit).toHaveBeenCalled()
})

test('changes screen lists files with counts and commits', async () => {
  const { fake, store } = await setup()
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  const onBack = vi.fn()
  render(
    <I18nProvider lang="en">
      <ChangesScreen store={store} onBack={onBack} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByRole('heading', { name: 'Changes' })).toBeTruthy()
  expect(screen.getByText('↑ Push 1')).toBeTruthy()
  expect(screen.getByText('+42')).toBeTruthy()
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(document.querySelector('[data-commit="1111111"]')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'docs: phone' } })
  fireEvent.click(screen.getByRole('button', { name: 'Commit' }))
  await flush()
  expect(fake.gitCalls.at(-1)!.action).toEqual({ op: 'commit', message: 'docs: phone' })
  expect(fake.gitCalls.at(-1)!.worktreeId).toBe('wt-main')
})

test('changes screen without a worktree lets you pick one', async () => {
  const { store } = await setup()
  render(
    <I18nProvider lang="en">
      <ChangesScreen store={store} onBack={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /feat\/desktop-tabs/ }))
  await flush()
  expect(store.get().selectedWorktree).toEqual({ hostId: 'h1', worktreeId: 'wt-tabs' })
  expect(screen.getByText('↑ Push 1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /MacBook \/ feat\/desktop-tabs ⌄/ }))
  expect(screen.getByRole('button', { name: 'MacBook / main' })).toBeTruthy()
})

test('changes screen does not commit over an unresolved conflict', async () => {
  const { fake, store } = await setup()
  fake.git.status = {
    ...fake.git.status,
    operation: 'rebase',
    changes: [{ path: 'a', status: 'M', area: 'unstaged', conflict: ['resolved'] }],
  }
  act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  render(
    <I18nProvider lang="en">
      <ChangesScreen readOnly store={store} onBack={() => {}} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'x' } })
  expect((screen.getByRole('button', { name: 'Commit' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/Resolve the conflicts in Pitter on your computer/)).toBeTruthy()
})

test('mobile settings: usage cards, theme, alerts, language and back', async () => {
  const { SettingsScreen } = await import('../src/mobile/SettingsScreen.js')
  const { SettingsProvider } = await import('../src/settings/SettingsProvider.js')
  const hosts = [
    connectedHost({ id: 'h1', name: 'MacBook' }),
    connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false }),
  ]
  const fake = fakeClient({ hosts })
  fake.usage.h1 = {
    hostId: 'h1',
    engines: [{ engine: 'claude', status: 'ok', plan: 'max_5x', windows: [{ kind: 'session', usedPercent: 62 }] }],
  }
  const onBack = vi.fn()
  const onLang = vi.fn()
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <SettingsScreen hosts={hosts} lang="en" onLang={onLang} onBack={onBack} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy()
  expect(screen.getByRole('region', { name: 'MacBook' }).textContent).toContain('Claude Code')
  expect(screen.getByText('62%')).toBeTruthy()
  expect(screen.getByText('1 connected')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Light' }))
  fireEvent.change(screen.getByLabelText('Send shortcut'), { target: { value: 'shift-enter' } })
  fireEvent.click(screen.getByLabelText('Queue follow-ups while working'))
  fireEvent.click(screen.getByLabelText('Needs-you alerts'))
  fireEvent.click(screen.getByLabelText('Alert at 80% of limit'))
  fireEvent.click(screen.getByRole('button', { name: '한국어' }))
  await flush()
  expect(fake.settingsCalls).toEqual([
    { theme: 'light' },
    { chatSendShortcut: 'shift-enter' },
    { chatQueueFollowUps: false },
    { notify: { needsYou: false } },
    { usage: { alert80: false } },
  ])
  expect(onLang).toHaveBeenCalledWith('ko')
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(onBack).toHaveBeenCalled()
})

test('mobile settings: screen viewing shows only the state, without a button', async () => {
  const { SettingsScreen } = await import('../src/mobile/SettingsScreen.js')
  const { SettingsProvider } = await import('../src/settings/SettingsProvider.js')
  const hosts = [
    connectedHost({ id: 'h1', name: 'MacBook' }),
    connectedHost({
      id: 'h2',
      name: 'Mac mini',
      isLocal: false,
      daemon: {
        state: 'connected',
        terminals: false,
        screen: { enabled: true, permission: { screen: true, input: false } },
      },
    }),
  ]
  const fake = fakeClient({ hosts })
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <SettingsScreen hosts={hosts} lang="en" onLang={vi.fn()} onBack={vi.fn()} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  const region = screen.getByRole('region', { name: 'Mac mini · Screen viewing' })
  expect(region.textContent).toContain('Screen viewing · on')
  expect(region.textContent).toContain('Accessibility')
  expect(region.querySelectorAll('button')).toHaveLength(0)
})

test('mobile settings: phone notifications turn on, send a test and turn off', async () => {
  const { SettingsScreen } = await import('../src/mobile/SettingsScreen.js')
  const { SettingsProvider } = await import('../src/settings/SettingsProvider.js')
  const hosts = [connectedHost({ id: 'h1', name: 'MacBook' })]
  const fake = fakeClient({ hosts })
  let sub: { endpoint: string } | null = null
  const env = {
    supported: true,
    ios: false,
    standalone: true,
    permission: () => 'default' as NotificationPermission,
    requestPermission: async () => 'granted' as NotificationPermission,
    getSubscription: async () =>
      sub && {
        toJSON: () => ({ endpoint: sub!.endpoint, keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: async () => !!(sub = null),
      },
    subscribe: async () => {
      sub = { endpoint: 'https://push.test/1' }
      return {
        toJSON: () => ({ endpoint: sub!.endpoint, keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: async () => true,
      }
    },
  }
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <SettingsScreen
          hosts={hosts}
          lang="en"
          onLang={vi.fn()}
          onBack={vi.fn()}
          push={{ env, api: fake.client.push }}
        />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Send test' }))
  await flush()
  expect(screen.getByText('Test sent')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
  await flush()
  expect(fake.pushCalls).toEqual(['subscribe', 'test', 'unsubscribe'])
  expect(screen.getByRole('button', { name: 'Turn on' })).toBeTruthy()
})

test('mobile settings: iPhone browser tab asks to add krill to the Home Screen', async () => {
  const { SettingsScreen } = await import('../src/mobile/SettingsScreen.js')
  const { SettingsProvider } = await import('../src/settings/SettingsProvider.js')
  const hosts = [connectedHost({ id: 'h1', name: 'MacBook' })]
  const fake = fakeClient({ hosts })
  const env = {
    supported: false,
    ios: true,
    standalone: false,
    permission: () => 'default' as NotificationPermission,
    requestPermission: async () => 'default' as NotificationPermission,
    getSubscription: async () => null,
    subscribe: async () => {
      throw new Error('no')
    },
  }
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <SettingsScreen
          hosts={hosts}
          lang="en"
          onLang={vi.fn()}
          onBack={vi.fn()}
          push={{ env, api: fake.client.push }}
        />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByText('Add Pitter to the Home Screen first')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull()
})

test('pair screen on the Windows desktop says computer', async () => {
  const claim = vi.fn(async () => ({ kind: 'device' as const, deviceName: 'Office PC' }))
  render(
    <I18nProvider lang="en">
      <PairScreen code="ABCD2345" claim={claim} onDone={vi.fn()} computer />
    </I18nProvider>,
  )
  expect(screen.getByRole('heading', { name: 'Add this computer' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Name of this computer'), { target: { value: 'Office PC' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add this computer' }))
  await flush()
  expect(claim).toHaveBeenCalledWith('ABCD2345', 'Office PC')
})

test('mobile settings: the daemon screen status row shows even without orca, and says disconnected when the daemon drops', async () => {
  const { SettingsScreen } = await import('../src/mobile/SettingsScreen.js')
  const { SettingsProvider } = await import('../src/settings/SettingsProvider.js')
  const hosts = [
    connectedHost({ id: 'h1', name: 'MacBook' }),
    connectedHost({
      id: 'h2',
      name: 'Mac mini',
      isLocal: false,
      state: 'disconnected',
      daemon: { state: 'disconnected', terminals: false, screen: { enabled: true } },
    }),
  ]
  const fake = fakeClient({ hosts })
  render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <SettingsScreen hosts={hosts} lang="en" onLang={vi.fn()} onBack={vi.fn()} />
      </SettingsProvider>
    </I18nProvider>,
  )
  await flush()
  const region = screen.getByRole('region', { name: 'Mac mini · Screen viewing' })
  expect(region.textContent).not.toContain('· on')
  expect(region.textContent).toContain('not reachable')
  expect(region.querySelectorAll('button')).toHaveLength(0)
})
