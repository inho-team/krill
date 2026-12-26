import { randomUUID } from 'node:crypto'
import { test, expect } from 'vitest'
import { closeTerminalChecked, createTerminalOnce, terminalChatTarget, listTerminalsPage } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { prepareScratchWorktree, destroyScratchWorktrees } from './scratch.js'

test('reading a chat in an empty test shell does not add a terminal', async () => {
  const host = process.env.PITTER_CONFORMANCE_HOST
  if (!host) throw new Error('Specify the test device.')
  prepareDevHome()
  const conn = loadDevHost(host)
  const worktreeId = (await prepareScratchWorktree(conn)).id
  const live = async () =>
    (await listTerminalsPage(conn)).terminals
      .filter((t) => t.worktreeId === worktreeId && t.live)
      .map((t) => t.handle)
      .sort()
  let terminal: string | undefined
  try {
    terminal = (await createTerminalOnce(conn, { worktreeId, requestId: randomUUID(), adopt: false })).handle
    const before = await live()
    expect(before).toContain(terminal)
    expect(await terminalChatTarget(conn, terminal)).toBeNull()
    expect(await live()).toEqual(before)
  } finally {
    if (terminal) await closeTerminalChecked(conn, terminal).finally(() => destroyScratchWorktrees(conn))
    else await destroyScratchWorktrees(conn)
  }
})
