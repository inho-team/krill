import type { MachinePort } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { AppUpdate, AwakeSetting } from '../src/api/client.js'
import { MachineTools, sizeText } from '../src/chrome/MachineTools.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
afterEach(() => {
  delete window.pitter
})

const port = (over: Partial<MachinePort> = {}): MachinePort => ({
  id: 'p1',
  port: 5173,
  url: 'http://localhost:5173',
  pid: 42,
  process: 'node',
  kind: 'workspace',
  owner: { worktreeId: 'wt-1', name: 'main' },
  ...over,
})
const local = connectedHost()
const remote = { ...connectedHost(), id: 'h2', name: 'Mini', isLocal: false }

function rig(setup: (c: ReturnType<typeof fakeClient>['client']) => void = () => {}, hosts = [local]) {
  const { client } = fakeClient()
  setup(client)
  const notify = vi.fn()
  const onOpenUrl = vi.fn()
  render(
    <I18nProvider lang="en">
      <MachineTools
        client={client}
        hosts={hosts}
        openTerminals={5}
        notify={notify}
        onOpenUrl={onOpenUrl}
        nameOf={(_h, w) => (w === 'wt-1' ? 'app / main' : undefined)}
      />
    </I18nProvider>,
  )
  return { client, notify, onOpenUrl }
}

test('counts only worktree ports, and ends one only after confirmation', async () => {
  const stop = vi.fn(async () => ({ state: 'refused' as const, reason: 'Ownership changed.' }))
  const { onOpenUrl } = rig(
    (c) => {
      c.machine.ports = async (h) => ({
        ports:
          h === 'h2'
            ? [port({ id: 'r', port: 3000 })]
            : [port(), port({ id: 'p2', port: 5432, kind: 'external', owner: undefined as never })],
      })
      c.machine.stopPort = stop
    },
    [local, remote],
  )
  await flush()
  fireEvent.click(screen.getByRole('button', { name: '2 workspace ports' }))
  await flush()
  const menu = screen.getByRole('dialog', { name: 'Ports' })
  expect(within(menu).getAllByText('app / main')).toHaveLength(2)
  fireEvent.click(within(menu).getByRole('button', { name: 'Open 5173' }))
  expect(onOpenUrl).toHaveBeenLastCalledWith('http://localhost:5173', 'h1')
  // Ports on another device open as that device's localhost.
  fireEvent.click(within(menu).getByRole('button', { name: 'Open 3000' }))
  expect(onOpenUrl).toHaveBeenLastCalledWith('http://localhost:5173', 'h2')
  // Those not belonging to a worktree cannot be ended.
  expect(within(menu).queryByRole('button', { name: 'Stop 5432' })).toBeNull()
  fireEvent.click(within(menu).getByRole('button', { name: 'Stop 5173' }))
  expect(stop).not.toHaveBeenCalled()
  const ask = within(menu).getByRole('alertdialog')
  expect(ask.textContent).toContain('Stop node (PID 42) on port 5173?')
  fireEvent.click(within(ask).getByRole('button', { name: 'Stop' }))
  await flush()
  expect(stop).toHaveBeenCalledWith('h1', { pid: 42, port: 5173 })
  expect(within(menu).getByRole('status').textContent).toBe('Not stopped: Ownership changed.')
})

test('reads resources only while open, and shows the reason for devices that could not be read', async () => {
  const read = vi.fn(async (h: string) => {
    if (h === 'h2') throw new Error('timeout')
    return {
      memory: { used: 8 * 1024 ** 3, total: 16 * 1024 ** 3, percent: 50 },
      cores: 8,
      orca: { memory: 1024 ** 3, cpu: 160 },
      worktrees: [{ worktreeId: 'x', name: 'main', repo: 'lib', memory: 1024 ** 2, cpu: 80, terminals: 1, agents: 0 }],
    }
  })
  rig((c) => (c.machine.resources = read), [local, remote])
  await flush()
  expect(read).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Resources' }))
  await flush()
  const menu = screen.getByRole('dialog', { name: 'Resources' })
  expect(menu.textContent).toContain('5 terminals open')
  expect(menu.textContent).toContain('Memory 8.0GB / 16.0GB · 50%')
  expect(menu.textContent).toContain('Orca and agents 1.0GB · CPU 20%')
  expect(menu.textContent).toContain('lib / main')
  expect(menu.textContent).toContain('Could not read: timeout')
  fireEvent.keyDown(menu, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(sizeText(1.5 * 1024 ** 3)).toBe('1.5GB')
})

test('hides updates when there is nothing to upgrade, and otherwise runs only the pressed one', async () => {
  rig()
  await flush()
  expect(screen.queryByRole('button', { name: /agent updates/ })).toBeNull()

  const run = vi.fn(async () => ({ state: 'failed' as const, output: 'npm ERR! EACCES' }))
  rig((c) => {
    c.machine.updates = async () => ({
      supported: true,
      updates: [
        { agent: 'claude', installed: '1.0', latest: '1.1', how: { kind: 'run', text: 'claude update' } },
        { agent: 'codex', installed: '2.0', latest: '2.1', how: { kind: 'command', text: 'npm i codex' } },
      ],
    })
    c.machine.runUpdate = run
  })
  await flush()
  fireEvent.click(screen.getByRole('button', { name: '2 agent updates' }))
  expect(run).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: /Copy command for Codex/ })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /^Update Claude/ }))
  await flush()
  expect(run).toHaveBeenCalledWith('h1', 'claude')
  expect(screen.getByRole('alert').textContent).toContain('EACCES')
})

test('keep awake exists only in the desktop app, with three modes and keeping the display on', async () => {
  rig()
  await flush()
  expect(screen.queryByRole('button', { name: /Keep awake/ })).toBeNull()
  let now = { mode: 'on', screen: false, active: true } as AwakeSetting & { active: boolean }
  const set = vi.fn(async (s: AwakeSetting) => (now = { ...s, active: s.mode === 'on' }))
  window.pitter = { sessionToken: '', appVersion: '', platform: 'darwin', caffeinate: { get: async () => now, set } }
  rig()
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Keep awake · On' }))
  fireEvent.click(screen.getByRole('checkbox', { name: /screen/ }))
  await flush()
  expect(set).toHaveBeenLastCalledWith({ mode: 'on', screen: true })
  fireEvent.click(screen.getByRole('radio', { name: /While agents work/ }))
  await flush()
  expect(set).toHaveBeenLastCalledWith({ mode: 'agents', screen: true })
  fireEvent.click(screen.getByRole('radio', { name: /Off/ }))
  await flush()
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /screen/ }).disabled).toBe(true)
  expect(screen.getByRole('button', { name: 'Keep awake · Off' }).getAttribute('data-on')).toBe('false')
})

test('shows a new Pitter version, pressing it calls the desktop confirmation, and it disappears once up to date', async () => {
  let tell: (n: AppUpdate | undefined) => void = () => {}
  const check = vi.fn(async () => true)
  window.pitter = {
    desktopOptions: {
      get: async () => ({ options: {}, canCheck: true, update: { version: '9.0.0', ready: false } }),
      check,
      onUpdate: (cb: typeof tell) => ((tell = cb), () => {}),
    },
  } as unknown as typeof window.pitter
  rig()
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'New version available: Pitter 9.0.0' }))
  expect(check).toHaveBeenCalledOnce()
  act(() => tell({ version: '9.0.0', ready: true }))
  screen.getByRole('button', { name: 'New version downloaded. Click to install: Pitter 9.0.0' })
  act(() => tell(undefined))
  expect(screen.queryByRole('button', { name: /Pitter 9/ })).toBeNull()
})
