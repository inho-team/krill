import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { Terminals } from '../src/terminals/terminals.js'
import { fakeDaemon, session, type TestShells } from './fake-daemon.js'
import { fakeOrca } from './fake-orca.js'

const until = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 10 })
const WT = { id: 'wt-1', repoId: 'repo-1', branch: 'main', path: 'C:\\p\\krill', isMain: true }

async function setup(
  over: Parameters<typeof fakeOrca>[0] = {},
  linked = true,
  daemonOver: NonNullable<Parameters<typeof fakeDaemon>[0]> & TestShells = {},
) {
  const { posixShells, supportsWslDistro, windowsShells, ...options } = daemonOver
  const daemon = await fakeDaemon(options)
  daemon.state.shells = { posixShells, supportsWslDistro, windowsShells }
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-terms-')))
  const fake = fakeOrca({ listWorktrees: async () => ({ truncated: false, worktrees: [WT] }), ...over })
  const daemons = new DaemonLinks(store, () => undefined)
  const hosts = new HostsService(store, fake.deps, () => undefined, 60_000, daemons)
  const trees: string[] = []
  hosts.on('tree', (id: string) => trees.push(id))
  const { id } = await hosts.addFromCode('win', 'code')
  const terminals = new Terminals({ deps: fake.deps, hosts, daemons, clientId: 'krill-desktop' })
  if (linked) {
    await daemons.link(id, daemon.codeText())
    await until(() => expect(daemons.get(id)!.state).toBe('connected'))
  }
  onTestFinished(async () => {
    daemons.stop()
    hosts.stop()
    await daemon.stop()
    store.close()
  })
  return { daemon, daemons, hosts, terminals, fake, id, trees, store }
}
const orcaCreated = (fake: ReturnType<typeof fakeOrca>) =>
  fake.agentCalls.filter((c) => c.method === 'createTerminal').length

test('a new terminal on a device with a daemon is created by the daemon in that worktree folder', async () => {
  const { daemon, terminals, fake, id } = await setup()
  expect(await terminals.open(id, 'wt-1')).toBe('krill:s1')
  expect(daemon.got).toEqual([expect.objectContaining({ type: 'create', cwd: 'C:\\p\\krill', worktreeId: 'wt-1' })])
  expect(orcaCreated(fake)).toBe(0)
  await expect(terminals.open(id, 'missing worktree')).rejects.toThrow('worktree')
})

test('says so when the daemon cannot be reached, and does not open an orca terminal instead', async () => {
  const { daemon, daemons, terminals, fake, id } = await setup()
  await daemon.stop()
  await until(() => expect(daemons.get(id)!.state).toBe('disconnected'))
  await expect(terminals.open(id, 'wt-1')).rejects.toThrow('Could not connect to the Pitter daemon')
  expect(orcaCreated(fake)).toBe(0)
})

test('orca creates it on a device without a daemon and for a WSL worktree', async () => {
  const plain = await setup({}, false)
  expect(await plain.terminals.open(plain.id, 'wt-1', 'Title')).toBe('term-new')
  expect(plain.fake.agentCalls[0]!.args).toEqual(['wt-1', 'Title'])
  for (const path of ['/home/x/krill', '\\\\wsl.localhost\\Ubuntu\\home\\x']) {
    const wsl = await setup({ listWorktrees: async () => ({ truncated: false, worktrees: [{ ...WT, path }] }) })
    expect(await wsl.terminals.open(wsl.id, 'wt-1')).toBe('term-new')
  }
})

test('input, size, phone size and close of an orca terminal go to orca', async () => {
  const closed: string[] = []
  const { daemon, terminals, fake, id } = await setup({ closeTerminal: async (_c, h) => void closed.push(h) })
  await terminals.input(id, 'term-1', 'a')
  await terminals.viewport(id, 'term-1', 100, 30)
  expect(await terminals.fit(id, 'term-1', { cols: 40, rows: 20 })).toMatchObject({ mode: 'mobile-fit' })
  await terminals.close(id, 'term-1')
  expect(fake.sent).toEqual([{ handle: 'term-1', data: 'a', client: 'desktop' }])
  expect(closed).toEqual(['term-1'])
  expect(daemon.got).toEqual([])
})

test('during the phone size the desktop size is only remembered, and it is restored when the phone leaves', async () => {
  const { daemon, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  const sizes = () => daemon.got.flatMap((m) => (m.type === 'resize' ? [`${m.cols}x${m.rows}`] : []))
  await terminals.viewport(id, t, 100, 30)
  await terminals.viewport(id, t, 100, 30)
  expect(await terminals.fit(id, t, { cols: 40, rows: 20 })).toEqual({ mode: 'mobile-fit', cols: 40, rows: 20 })
  await terminals.viewport(id, t, 120, 35)
  expect(sizes()).toEqual(['100x30', '40x20'])
  expect(await terminals.fit(id, t, 'restore')).toEqual({ mode: 'desktop-fit', cols: 120, rows: 35 })
  expect(sizes()).toEqual(['100x30', '40x20', '120x35'])
})

test('a terminal the desktop never saw goes back to the size from before the phone attached', async () => {
  const { daemon, daemons, terminals, id } = await setup()
  daemon.state.sessions = [session('s9', { cols: 132, rows: 43 })]
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() => expect(daemons.get(id)!.sessions).toHaveLength(1))
  await terminals.fit(id, 'krill:s9', { cols: 40, rows: 20 })
  await terminals.fit(id, 'krill:s9', { cols: 45, rows: 20 })
  expect(await terminals.fit(id, 'krill:s9', 'restore')).toMatchObject({ cols: 132, rows: 43 })
})

test('even a one-row pane is fitted to the smallest size the daemon accepts', async () => {
  const { daemon, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  expect(await terminals.fit(id, t, { cols: 60, rows: 1 })).toEqual({ mode: 'mobile-fit', cols: 60, rows: 2 })
  await terminals.fit(id, t, 'restore')
  await terminals.viewport(id, t, 80, 1)
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 80, rows: 2 })
})

test('can change to the phone size and back even before the list arrives after creating', async () => {
  const { daemon, terminals, id } = await setup()
  daemon.state.holdList = true
  const t = await terminals.open(id, 'wt-1')
  await terminals.fit(id, t, { cols: 40, rows: 20 })
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 40, rows: 20 })
  expect(await terminals.fit(id, t, 'restore')).toEqual({ mode: 'desktop-fit', cols: 80, rows: 24 })
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 80, rows: 24 })
})

test('when it cannot change to the phone size, the desktop size stays in use', async () => {
  const { daemon, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  await terminals.viewport(id, t, 100, 30)
  daemon.state.refuseSize = true
  await expect(terminals.fit(id, t, { cols: 40, rows: 20 })).rejects.toThrow('size')
  daemon.state.refuseSize = false
  await terminals.viewport(id, t, 120, 40)
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 120, rows: 40 })
})

test('a size changed while disconnected is applied when it attaches again', async () => {
  const { daemon, daemons, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  await daemon.stop()
  await until(() => expect(daemons.get(id)!.state).toBe('disconnected'))
  await terminals.viewport(id, t, 99, 33)
  await daemon.restart()
  await until(() => expect(daemon.state.sessions[0]).toMatchObject({ cols: 99, rows: 33 }))
})

test('daemon terminals show together with orca terminals of the same worktree', async () => {
  const { daemon, hosts, terminals, id, trees } = await setup()
  await terminals.open(id, 'wt-1')
  daemon.state.sessions.push(session('s2', { worktreeId: 'wt-1', alive: false, title: 'finished' }), session('s3'))
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() => expect(trees).toContain(id))
  const tree = await vi.waitFor(async () => {
    const t = await hosts.tree(id)
    expect(t).toHaveLength(2)
    return t
  })
  expect(tree[0]!.worktrees[0]!.terminals).toEqual([
    { id: 'term-1', title: 'zsh' },
    { id: 'krill:s1', title: 'PowerShell' },
    { id: 'krill:s2', title: 'finished', ended: true },
  ])
  // Those without a matching worktree are not thrown away either.
  expect(tree[1]).toMatchObject({ kind: 'krill', worktrees: [{ terminals: [{ id: 'krill:s3' }] }] })
})

test('an empty list when the orca app is off and there are no daemon terminals', async () => {
  const { hosts, fake, id } = await setup({ listRepos: async () => Promise.reject(new Error('must not be called')) })
  fake.disconnect('off')
  expect(await hosts.tree(id)).toEqual([])
})

test('a change of only the title does not make the list be read again', async () => {
  const { daemon, terminals, id, trees, daemons } = await setup()
  await terminals.open(id, 'wt-1')
  await until(() => expect(trees.length).toBeGreaterThan(0))
  const before = trees.length
  daemon.state.sessions[0]!.title = 'Progress 50%'
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() => expect(daemons.get(id)!.sessions[0]!.title).toBe('Progress 50%'))
  expect(trees).toHaveLength(before)
})

test('daemon terminals show even when the orca app is off', async () => {
  const { terminals, hosts, fake, id, trees } = await setup()
  await terminals.open(id, 'wt-1')
  await until(() => expect(trees.length).toBeGreaterThan(0))
  const before = trees.length
  fake.disconnect('off')
  expect(trees.length).toBeGreaterThan(before)
  expect(await hosts.tree(id)).toEqual([
    expect.objectContaining({
      kind: 'krill',
      worktrees: [expect.objectContaining({ terminals: [expect.anything()] })],
    }),
  ])
  await terminals.input(id, 'krill:s1', 'x')
})

test('revoking the daemon connection tells the watching screens that it ended', async () => {
  const { daemons, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  const got: string[] = []
  await terminals.openStream(
    id,
    t,
    { cols: 80, rows: 24 },
    {
      onSnapshot: () => got.push('screen'),
      onData: () => undefined,
      onResize: () => undefined,
      onEnd: (why) => got.push(`end ${why.reason}`),
    },
  )
  await until(() => expect(got).toEqual(['screen']))
  await daemons.unlink(id)
  expect(got).toEqual(['screen', 'end end'])
  await expect(terminals.input(id, t, 'x')).rejects.toThrow('No Pitter daemon')
})

const SCREEN_ONLY = { platform: 'darwin', terminals: false, screen: { enabled: false } }

test('orca creates a new terminal on a device with a screen-only daemon', async () => {
  const { daemon, terminals, id } = await setup({}, true, SCREEN_ONLY)
  expect(await terminals.open(id, 'wt-1')).toBe('term-new')
  expect(daemon.got).toEqual([])
})

test('orca creates a new terminal even while the screen-only daemon is disconnected', async () => {
  const { daemon, daemons, terminals, id } = await setup({}, true, SCREEN_ONLY)
  await daemon.stop()
  await until(() => expect(daemons.get(id)!.state).toBe('disconnected'))
  expect(await terminals.open(id, 'wt-1')).toBe('term-new')
})

test('with only a screen-only daemon and orca off, gives the same error as without a daemon', async () => {
  const over = { listRepos: async () => Promise.reject(new Error('orca is off')) }
  const plain = await setup(over, false)
  const only = await setup(over, true, SCREEN_ONLY)
  plain.fake.disconnect('off')
  only.fake.disconnect('off')
  await expect(plain.hosts.tree(plain.id)).rejects.toThrow('orca is off')
  await expect(only.hosts.tree(only.id)).rejects.toThrow('orca is off')
})

test('right after a server restart, orca creates a new terminal on a screen-only device even when the daemon cannot be reached', async () => {
  const { daemon, daemons, hosts, store, fake, id } = await setup({}, true, SCREEN_ONLY)
  expect(store.daemons.list()).toEqual([expect.objectContaining({ terminals: false })])
  await daemon.stop()
  daemons.stop()
  const again = new DaemonLinks(store, () => undefined)
  onTestFinished(() => again.stop())
  again.start()
  const restarted = new Terminals({ deps: fake.deps, hosts, daemons: again, clientId: 'krill-desktop' })
  // No hello has arrived yet.
  expect(again.get(id)!.state).not.toBe('connected')
  expect(again.get(id)!.terminals).toBe(false)
  expect(await restarted.open(id, 'wt-1')).toBe('term-new')
})

test('deletes the saved value when the daemon says it takes terminals again', async () => {
  const { daemon, daemons, store, terminals, id } = await setup({}, true, SCREEN_ONLY)
  expect(store.daemons.list()[0]).toMatchObject({ terminals: false })
  daemon.state.terminals = undefined
  daemon.drop()
  await until(() => expect(daemons.get(id)!.terminals).toBe(true))
  expect(store.daemons.list()[0]).not.toHaveProperty('terminals')
  expect(await terminals.open(id, 'wt-1')).toBe('krill:s1')
})

test('only a shell offered by the Windows daemon can be set, and a reset creates with the default options', async () => {
  const { hosts, terminals, daemon, id } = await setup({}, true, { windowsShells: ['cmd.exe', 'pwsh.exe'] })
  expect(hosts.setTerminalShell(id, { shell: 'git-bash' })).toBeUndefined()
  expect(hosts.setTerminalShell(id, { shell: 'pwsh.exe' })?.shell).toBe('pwsh.exe')
  await terminals.open(id, 'wt-1')
  expect(daemon.got.at(-1)).toMatchObject({ type: 'create', windowsShell: 'pwsh.exe' })
  hosts.setTerminalShell(id, { shell: null })
  await terminals.open(id, 'wt-1')
  expect(daemon.got.at(-1)).not.toHaveProperty('windowsShell')
})
test('passes the shell to Orca on Windows apart from the command, and leaves out a Git Bash that cannot be used', async () => {
  const { hosts, terminals, fake, id } = await setup({}, false)
  const conn = fake.conns[0]!
  if (conn.state.kind !== 'connected') throw new Error('not connected')
  conn.state.capabilities = ['terminal.create-shell-selection.v1', 'session-tabs.terminal-shell-choices.v1']
  conn.state.windows = { gitBashAvailable: false, defaultShell: 'powershell.exe' }
  expect(hosts.terminalShell(id).choices).not.toContain('git-bash')
  hosts.setTerminalShell(id, { shell: 'cmd.exe' })
  await terminals.open(id, 'wt-1', 'build')
  expect(fake.agentCalls.find((c) => c.method === 'createTerminal')?.args).toEqual([
    'wt-1',
    'build',
    undefined,
    'cmd.exe',
  ])
})

test('passes a POSIX shell registered on the device and its arguments only to new terminals, and resets it', async () => {
  const { hosts, terminals, daemon, id } = await setup({}, true, {
    platform: 'darwin',
    posixShells: ['/bin/bash', '/bin/zsh'],
  })
  const posix = { file: '/bin/bash', args: ['--rcfile', '/tmp/my file'] }
  expect(hosts.setTerminalShell(id, { shell: null, posix: { file: '/missing' } })).toBeUndefined()
  expect(hosts.setTerminalShell(id, { shell: null, posix })?.posix).toEqual(posix)
  await terminals.open(id, 'wt-1')
  expect(daemon.got.at(-1)).toMatchObject({ type: 'create', posix })
  hosts.setTerminalShell(id, { shell: null })
  await terminals.open(id, 'wt-1')
  expect(daemon.got.at(-1)).not.toHaveProperty('posix')
})
test('on a device that supports WSL distributions, reads an existing string setting and passes on a new distribution', async () => {
  const { hosts, terminals, daemon, id, store } = await setup({}, true, {
    windowsShells: ['wsl.exe'],
    supportsWslDistro: true,
  })
  store.setSetting('terminalShell.' + id, 'wsl.exe')
  expect(hosts.terminalShell(id).shell).toBe('wsl.exe')
  hosts.setTerminalShell(id, { shell: 'wsl.exe', wslDistro: 'Dev Linux' })
  await terminals.open(id, 'wt-1')
  expect(daemon.got.at(-1)).toMatchObject({ type: 'create', windowsShell: 'wsl.exe', wslDistro: 'Dev Linux' })
})
test('does not save a profile that an older daemon does not support', async () => {
  const { hosts, id } = await setup({}, true, { windowsShells: ['wsl.exe'] })
  expect(hosts.setTerminalShell(id, { shell: 'wsl.exe', wslDistro: 'Ubuntu' })).toBeUndefined()
  expect(hosts.setTerminalShell(id, { shell: null, posix: { file: '/bin/zsh' } })).toBeUndefined()
})
