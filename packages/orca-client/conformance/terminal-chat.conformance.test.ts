import { randomUUID } from 'node:crypto'
import { test, expect } from 'vitest'
import { closeTerminalChecked, createTerminalOnce, terminalChatTarget, listTerminalsPage } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { prepareScratchWorktree, destroyScratchWorktrees } from './scratch.js'

test('시험용 빈 셸에서 채팅을 조회해도 터미널이 추가되지 않는다', async () => {
  const host = process.env.PITTER_CONFORMANCE_HOST
  if (!host) throw new Error('시험 기기를 지정하세요.')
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
