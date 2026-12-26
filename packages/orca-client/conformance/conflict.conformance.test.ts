import type { GitStatus, PausedOperation } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { closeTerminal, orcaFiles, orcaGit, sendInput, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Actually resolves, continues and aborts merge, rebase, cherry-pick and revert conflicts in a test worktree.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')

let conn: OrcaConnection
let wt: string
let terminal: string | undefined
let branch: string
/** Two commits diverged from base: side edited a.txt and deleted b.txt; mine edited both. */
let [base, side, mine] = ['', '', '']

const status = () => orcaGit.status(conn, wt)
const put = async (path: string, text: string) => {
  const at = { worktree: `id:${wt}`, expectedExecutionHostId: 'local', relativePath: path }
  await raw(conn, 'files.delete', at)
  await raw(conn, 'files.writeBase64', { ...at, contentBase64: Buffer.from(text).toString('base64') })
}
const commit = async (message: string) => {
  const paths = [...new Set((await status()).changes.map((c) => c.path))]
  await orcaGit.act(conn, wt, { op: 'stage', paths })
  await orcaGit.act(conn, wt, { op: 'commit', message })
  return (await status()).head!
}
const until = async (what: string, done: (s: GitStatus) => boolean) => {
  let s = await status()
  for (let i = 0; i < 60 && !done(s); i++) {
    await new Promise((r) => setTimeout(r, 250))
    s = await status()
  }
  if (!done(s)) throw new Error(`${what}: ${JSON.stringify({ ...s, changes: s.changes.length })}`)
  return s
}
/** Only git commands orca has no RPC for (merge, rebase onto a commit, reset, returning from a detached commit) are sent through a terminal. */
const type = (command: string) =>
  sendInput(conn, terminal!, `${command}\r`, { id: 'krill-conformance', type: 'desktop' })

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  wt = (await prepareScratchWorktree(conn)).id
  const made = (await raw(conn, 'terminal.create', { worktree: `id:${wt}`, title: 'krill-conflict' })) as {
    terminal: { handle: string }
  }
  terminal = made.terminal.handle
  branch = (await status()).branch!
  await put('a.txt', 'base\n')
  await put('b.txt', 'base\n')
  base = await commit('krill: base')
  await orcaGit.act(conn, wt, { op: 'checkout', commitId: base })
  await put('a.txt', 'side\n')
  await orcaFiles.remove(conn, wt, { path: 'b.txt', folder: false })
  side = await commit('krill: side')
  await type(`git switch ${branch}`)
  await until('Could not return to the branch', (s) => s.branch === branch)
  await put('a.txt', 'mine\n')
  await put('b.txt', 'mine\n')
  mine = await commit('krill: mine')
})
afterAll(async () => {
  if (terminal) await closeTerminal(conn, terminal).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

const START: Record<PausedOperation, () => Promise<unknown>> = {
  merge: () => type(`git merge ${side}`),
  rebase: () => type(`git rebase ${side}`),
  'cherry-pick': () => orcaGit.act(conn, wt, { op: 'cherryPick', commitId: side }),
  revert: () => orcaGit.act(conn, wt, { op: 'revert', commitId: base }),
}

test.each(Object.keys(START) as PausedOperation[])('resolves, continues, aborts %s', async (operation) => {
  const start = async () => {
    const r = await START[operation]()
    if (operation === 'cherry-pick' || operation === 'revert') expect(r).toEqual({ ok: true, note: 'conflicted' })
    return until('Did not stop on a conflict', (s) => s.operation === operation && s.changes.some((c) => c.conflict))
  }
  const fixes = (s: GitStatus) =>
    Object.fromEntries(s.changes.filter((c) => c.conflict).map((c) => [c.path, c.conflict!]))

  const first = await start()
  expect(typeof first.run).toBe('string')
  // revert undoes the commit that created both files, so both are "deleted on one side" conflicts.
  const both = ['keep', 'delete']
  expect(fixes(first)).toEqual({ 'a.txt': operation === 'revert' ? both : ['resolved'], 'b.txt': both })

  // Aborting or continuing after looking at another operation does nothing.
  expect(await orcaGit.act(conn, wt, { op: 'abort', operation, run: 'other' })).toEqual({ ok: true, note: 'stale' })
  const at = { op: 'continue', operation, head: first.head, run: first.run } as const
  expect(await orcaGit.act(conn, wt, { ...at, head: '0'.repeat(40) })).toEqual({ ok: true, note: 'stale' })
  expect(await orcaGit.act(conn, wt, { ...at, run: 'other' })).toEqual({ ok: true, note: 'stale' })
  // If conflicts remain, git refuses and stays stopped.
  await expect(orcaGit.act(conn, wt, at)).rejects.toMatchObject({ name: 'OrcaRpcError' })
  expect(await status()).toMatchObject({ operation, run: first.run })

  expect(await orcaGit.act(conn, wt, { op: 'abort', operation, run: first.run! })).toEqual({ ok: true })
  expect(await status()).toMatchObject({ operation: 'unknown', head: mine, changes: [], branch })

  const second = await start()
  expect(second.run).not.toBe(first.run)
  if (operation === 'revert') await orcaGit.resolve(conn, wt, 'a.txt', 'keep')
  else {
    await put('a.txt', 'both\n')
    await orcaGit.resolve(conn, wt, 'a.txt', 'resolved')
  }
  await orcaGit.resolve(conn, wt, 'b.txt', operation === 'merge' ? 'keep' : 'delete')
  const ready = await status()
  expect(fixes(ready)).toEqual({})
  expect(ready).toMatchObject({ operation, run: second.run })
  expect(await orcaGit.act(conn, wt, { op: 'continue', operation, head: ready.head, run: ready.run })).toEqual({
    ok: true,
  })
  const done = await status()
  expect(done).toMatchObject({ operation: 'unknown', changes: [], branch })
  expect(done.head).not.toBe(mine)
  expect((await orcaFiles.read(conn, wt, 'a.txt')).content).toBe(operation === 'revert' ? 'mine\n' : 'both\n')
  const b = orcaFiles.read(conn, wt, 'b.txt')
  if (operation === 'merge') expect((await b).content).toBe('mine\n')
  else await expect(b).rejects.toMatchObject({ name: 'OrcaRpcError' })

  await type(`git reset --hard ${mine}`)
  await until('Could not restore', (s) => s.head === mine && !s.changes.length)
})

test('reports when continuing stops again at the next commit', async () => {
  await put('a.txt', 'mine 2\n')
  const second = await commit('krill: mine 2')
  await START.rebase()
  const s = await until('Did not stop on a conflict', (x) => x.operation === 'rebase')
  await put('a.txt', 'both\n')
  await orcaGit.resolve(conn, wt, 'a.txt', 'resolved')
  await orcaGit.resolve(conn, wt, 'b.txt', 'keep')
  const next = await orcaGit.act(conn, wt, { op: 'continue', operation: 'rebase', head: s.head, run: s.run })
  expect(next).toEqual({ ok: true, note: 'conflicted' })
  // Continuing again after looking at the earlier step does nothing.
  expect(await orcaGit.act(conn, wt, { op: 'continue', operation: 'rebase', head: s.head, run: s.run })).toEqual({
    ok: true,
    note: 'stale',
  })
  await orcaGit.act(conn, wt, { op: 'abort', operation: 'rebase', run: s.run! })
  expect(await status()).toMatchObject({ operation: 'unknown', head: second })
})
