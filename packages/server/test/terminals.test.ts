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

test('데몬이 붙은 기기의 새 터미널은 데몬이 그 워크트리 폴더에서 만든다', async () => {
  const { daemon, terminals, fake, id } = await setup()
  expect(await terminals.open(id, 'wt-1')).toBe('krill:s1')
  expect(daemon.got).toEqual([expect.objectContaining({ type: 'create', cwd: 'C:\\p\\krill', worktreeId: 'wt-1' })])
  expect(orcaCreated(fake)).toBe(0)
  await expect(terminals.open(id, '없는 워크트리')).rejects.toThrow('워크트리')
})

test('데몬에 연결할 수 없으면 알리고, orca 터미널을 대신 열지 않는다', async () => {
  const { daemon, daemons, terminals, fake, id } = await setup()
  await daemon.stop()
  await until(() => expect(daemons.get(id)!.state).toBe('disconnected'))
  await expect(terminals.open(id, 'wt-1')).rejects.toThrow('Pitter 데몬에 연결할 수 없다')
  expect(orcaCreated(fake)).toBe(0)
})

test('데몬이 없는 기기와 WSL 워크트리는 orca가 만든다', async () => {
  const plain = await setup({}, false)
  expect(await plain.terminals.open(plain.id, 'wt-1', '제목')).toBe('term-new')
  expect(plain.fake.agentCalls[0]!.args).toEqual(['wt-1', '제목'])
  for (const path of ['/home/x/krill', '\\\\wsl.localhost\\Ubuntu\\home\\x']) {
    const wsl = await setup({ listWorktrees: async () => ({ truncated: false, worktrees: [{ ...WT, path }] }) })
    expect(await wsl.terminals.open(wsl.id, 'wt-1')).toBe('term-new')
  }
})

test('orca 터미널의 입력·크기·폰 크기·닫기는 orca로 간다', async () => {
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

test('폰 크기 동안 데스크톱 크기는 기억만 하고, 폰이 떠나면 되돌린다', async () => {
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

test('데스크톱이 본 적 없는 터미널은 폰이 붙기 전 크기로 되돌린다', async () => {
  const { daemon, daemons, terminals, id } = await setup()
  daemon.state.sessions = [session('s9', { cols: 132, rows: 43 })]
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() => expect(daemons.get(id)!.sessions).toHaveLength(1))
  await terminals.fit(id, 'krill:s9', { cols: 40, rows: 20 })
  await terminals.fit(id, 'krill:s9', { cols: 45, rows: 20 })
  expect(await terminals.fit(id, 'krill:s9', 'restore')).toMatchObject({ cols: 132, rows: 43 })
})

test('한 줄짜리 칸도 데몬이 받는 가장 작은 크기로 맞춘다', async () => {
  const { daemon, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  expect(await terminals.fit(id, t, { cols: 60, rows: 1 })).toEqual({ mode: 'mobile-fit', cols: 60, rows: 2 })
  await terminals.fit(id, t, 'restore')
  await terminals.viewport(id, t, 80, 1)
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 80, rows: 2 })
})

test('만들고 나서 목록이 오기 전에도 폰 크기로 바꿨다가 되돌린다', async () => {
  const { daemon, terminals, id } = await setup()
  daemon.state.holdList = true
  const t = await terminals.open(id, 'wt-1')
  await terminals.fit(id, t, { cols: 40, rows: 20 })
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 40, rows: 20 })
  expect(await terminals.fit(id, t, 'restore')).toEqual({ mode: 'desktop-fit', cols: 80, rows: 24 })
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 80, rows: 24 })
})

test('폰 크기로 바꾸지 못하면 데스크톱 크기가 그대로 쓰인다', async () => {
  const { daemon, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  await terminals.viewport(id, t, 100, 30)
  daemon.state.refuseSize = true
  await expect(terminals.fit(id, t, { cols: 40, rows: 20 })).rejects.toThrow('크기')
  daemon.state.refuseSize = false
  await terminals.viewport(id, t, 120, 40)
  expect(daemon.state.sessions[0]).toMatchObject({ cols: 120, rows: 40 })
})

test('끊긴 동안 바뀐 크기는 다시 붙으면 맞춘다', async () => {
  const { daemon, daemons, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  await daemon.stop()
  await until(() => expect(daemons.get(id)!.state).toBe('disconnected'))
  await terminals.viewport(id, t, 99, 33)
  await daemon.restart()
  await until(() => expect(daemon.state.sessions[0]).toMatchObject({ cols: 99, rows: 33 }))
})

test('데몬 터미널이 같은 워크트리의 orca 터미널과 함께 보인다', async () => {
  const { daemon, hosts, terminals, id, trees } = await setup()
  await terminals.open(id, 'wt-1')
  daemon.state.sessions.push(session('s2', { worktreeId: 'wt-1', alive: false, title: '끝남' }), session('s3'))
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
    { id: 'krill:s2', title: '끝남', ended: true },
  ])
  // 맞는 워크트리가 없는 것도 버려두지 않는다.
  expect(tree[1]).toMatchObject({ kind: 'krill', worktrees: [{ terminals: [{ id: 'krill:s3' }] }] })
})

test('orca 앱이 꺼져 있고 데몬 터미널도 없으면 빈 목록이다', async () => {
  const { hosts, fake, id } = await setup({ listRepos: async () => Promise.reject(new Error('불리면 안 된다')) })
  fake.disconnect('꺼짐')
  expect(await hosts.tree(id)).toEqual([])
})

test('제목만 바뀐 것은 목록을 다시 읽게 하지 않는다', async () => {
  const { daemon, terminals, id, trees, daemons } = await setup()
  await terminals.open(id, 'wt-1')
  await until(() => expect(trees.length).toBeGreaterThan(0))
  const before = trees.length
  daemon.state.sessions[0]!.title = '진행 50%'
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await until(() => expect(daemons.get(id)!.sessions[0]!.title).toBe('진행 50%'))
  expect(trees).toHaveLength(before)
})

test('orca 앱이 꺼져 있어도 데몬 터미널은 보인다', async () => {
  const { terminals, hosts, fake, id, trees } = await setup()
  await terminals.open(id, 'wt-1')
  await until(() => expect(trees.length).toBeGreaterThan(0))
  const before = trees.length
  fake.disconnect('꺼짐')
  expect(trees.length).toBeGreaterThan(before)
  expect(await hosts.tree(id)).toEqual([
    expect.objectContaining({
      kind: 'krill',
      worktrees: [expect.objectContaining({ terminals: [expect.anything()] })],
    }),
  ])
  await terminals.input(id, 'krill:s1', 'x')
})

test('데몬 연결을 해제하면 보던 화면에 끝났다고 알린다', async () => {
  const { daemons, terminals, id } = await setup()
  const t = await terminals.open(id, 'wt-1')
  const got: string[] = []
  await terminals.openStream(
    id,
    t,
    { cols: 80, rows: 24 },
    {
      onSnapshot: () => got.push('화면'),
      onData: () => undefined,
      onResize: () => undefined,
      onEnd: (why) => got.push(`끝 ${why.reason}`),
    },
  )
  await until(() => expect(got).toEqual(['화면']))
  await daemons.unlink(id)
  expect(got).toEqual(['화면', '끝 end'])
  await expect(terminals.input(id, t, 'x')).rejects.toThrow('Pitter 데몬이 없다')
})

const SCREEN_ONLY = { platform: 'darwin', terminals: false, screen: { enabled: false } }

test('화면 전용 데몬이 붙은 기기의 새 터미널은 orca가 만든다', async () => {
  const { daemon, terminals, id } = await setup({}, true, SCREEN_ONLY)
  expect(await terminals.open(id, 'wt-1')).toBe('term-new')
  expect(daemon.got).toEqual([])
})

test('화면 전용 데몬이 끊겨 있어도 새 터미널은 orca가 만든다', async () => {
  const { daemon, daemons, terminals, id } = await setup({}, true, SCREEN_ONLY)
  await daemon.stop()
  await until(() => expect(daemons.get(id)!.state).toBe('disconnected'))
  expect(await terminals.open(id, 'wt-1')).toBe('term-new')
})

test('화면 전용 데몬만 있고 orca가 꺼져 있으면 데몬이 없을 때와 같은 오류를 낸다', async () => {
  const over = { listRepos: async () => Promise.reject(new Error('orca 꺼짐')) }
  const plain = await setup(over, false)
  const only = await setup(over, true, SCREEN_ONLY)
  plain.fake.disconnect('꺼짐')
  only.fake.disconnect('꺼짐')
  await expect(plain.hosts.tree(plain.id)).rejects.toThrow('orca 꺼짐')
  await expect(only.hosts.tree(only.id)).rejects.toThrow('orca 꺼짐')
})

test('서버를 다시 켠 직후 데몬에 닿지 않아도 화면 전용 기기의 새 터미널은 orca가 만든다', async () => {
  const { daemon, daemons, hosts, store, fake, id } = await setup({}, true, SCREEN_ONLY)
  expect(store.daemons.list()).toEqual([expect.objectContaining({ terminals: false })])
  await daemon.stop()
  daemons.stop()
  const again = new DaemonLinks(store, () => undefined)
  onTestFinished(() => again.stop())
  again.start()
  const restarted = new Terminals({ deps: fake.deps, hosts, daemons: again, clientId: 'krill-desktop' })
  // 아직 hello를 받지 못했다.
  expect(again.get(id)!.state).not.toBe('connected')
  expect(again.get(id)!.terminals).toBe(false)
  expect(await restarted.open(id, 'wt-1')).toBe('term-new')
})

test('데몬이 터미널을 다시 맡겠다고 알리면 저장한 값을 지운다', async () => {
  const { daemon, daemons, store, terminals, id } = await setup({}, true, SCREEN_ONLY)
  expect(store.daemons.list()[0]).toMatchObject({ terminals: false })
  daemon.state.terminals = undefined
  daemon.drop()
  await until(() => expect(daemons.get(id)!.terminals).toBe(true))
  expect(store.daemons.list()[0]).not.toHaveProperty('terminals')
  expect(await terminals.open(id, 'wt-1')).toBe('krill:s1')
})

test('Windows 데몬에서 제공한 셸만 지정하고 초기화하면 기본 옵션으로 만든다', async () => {
  const { hosts, terminals, daemon, id } = await setup({}, true, { windowsShells: ['cmd.exe', 'pwsh.exe'] })
  expect(hosts.setTerminalShell(id, { shell: 'git-bash' })).toBeUndefined()
  expect(hosts.setTerminalShell(id, { shell: 'pwsh.exe' })?.shell).toBe('pwsh.exe')
  await terminals.open(id, 'wt-1')
  expect(daemon.got.at(-1)).toMatchObject({ type: 'create', windowsShell: 'pwsh.exe' })
  hosts.setTerminalShell(id, { shell: null })
  await terminals.open(id, 'wt-1')
  expect(daemon.got.at(-1)).not.toHaveProperty('windowsShell')
})
test('Windows Orca에 셸을 명령과 분리해 전달하고 사용할 수 없는 Git Bash를 제외한다', async () => {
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

test('기기에 등록된 POSIX 셸과 인수를 새 터미널에만 전달하고 초기화한다', async () => {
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
test('WSL 배포판을 지원하는 기기에서 기존 문자열 설정을 읽고 새 배포판을 전달한다', async () => {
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
test('이전 데몬에는 지원하지 않는 프로필을 저장하지 않는다', async () => {
  const { hosts, id } = await setup({}, true, { windowsShells: ['wsl.exe'] })
  expect(hosts.setTerminalShell(id, { shell: 'wsl.exe', wslDistro: 'Ubuntu' })).toBeUndefined()
  expect(hosts.setTerminalShell(id, { shell: null, posix: { file: '/bin/zsh' } })).toBeUndefined()
})
