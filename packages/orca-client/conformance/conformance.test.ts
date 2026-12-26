import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  callOrca,
  closeTerminal,
  createTerminal,
  listRepos,
  listTerminals,
  listWorktrees,
  OrcaStatusShape,
  openTerminalStream,
  sendInput,
  updateViewport,
  type OrcaConnection,
} from '../src/index.js'
import { collector } from './collector.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')

const CLIENT = { id: 'krill-conformance', type: 'desktop' } as const
let conn: OrcaConnection
let worktreeId: string
// On Windows devices PowerShell is the default shell, so there is no stty.
let windows = false

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  const wt = await prepareScratchWorktree(conn)
  worktreeId = wt.id
  windows = /^[A-Za-z]:[\\/]/.test(wt.path)
})

afterAll(async () => {
  if (conn) await destroyScratchWorktrees(conn)
})

test('status.get gives the app version and protocol', async () => {
  const status = await callOrca(conn, 'status.get', undefined, OrcaStatusShape)
  expect(status.appVersion).toMatch(/^\d+\.\d+\.\d+/)
  expect(typeof status.runtimeProtocolVersion).toBe('number')
})

test('the repository, worktree and terminal lists have the right shape', async () => {
  const repos = await listRepos(conn)
  expect(repos.length).toBeGreaterThan(0)
  const { worktrees } = await listWorktrees(conn)
  expect(worktrees.some((w) => w.id === worktreeId)).toBe(true)
  await listTerminals(conn)
})

test('terminal: subscribe and first screen → input → output → resize → ends when closed', async () => {
  const { handle } = await createTerminal(conn, worktreeId, 'krill-conformance')
  const c = collector()
  const stream = await openTerminalStream(conn, handle, { clientId: CLIENT.id, cols: 80, rows: 24 }, c.sink)
  try {
    await c.until(() => c.snapshot() !== undefined, 'first screen')
    expect(c.snapshot()).toMatchObject({ cols: 80, rows: 24 })
    // Checks a value that appears only if the shell computes it (so that echoed input alone does not pass).
    await sendInput(conn, handle, 'echo krill-$((20+22))\r', CLIENT)
    await c.until(() => c.output().includes('krill-42'), 'command output')
    const vp = await updateViewport(conn, handle, 100, 30, CLIENT.id)
    expect(vp).toBeTruthy()
    const sizeCmd = windows
      ? '"$($Host.UI.RawUI.WindowSize.Height) $($Host.UI.RawUI.WindowSize.Width)"\r'
      : 'stty size\r'
    await sendInput(conn, handle, sizeCmd, CLIENT)
    await c.until(() => c.output().includes('30 100'), 'changed size')
    await closeTerminal(conn, handle)
    await c.until(() => c.ended() !== undefined, 'close notification')
    expect(c.ended()).toEqual({ reason: 'end' })
  } finally {
    stream.close()
  }
})

test('a created terminal appears as live in the list', async () => {
  const { handle } = await createTerminal(conn, worktreeId, 'krill-conformance-list')
  try {
    const terminals = await listTerminals(conn)
    expect(terminals.find((t) => t.handle === handle)).toMatchObject({ worktreeId, live: true })
  } finally {
    await closeTerminal(conn, handle)
  }
})
