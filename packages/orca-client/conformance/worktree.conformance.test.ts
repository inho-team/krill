import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  atRiskFiles,
  createWorktree,
  defaultBaseRef,
  listWorktrees,
  orcaGit,
  removeWorktree,
  searchBaseRefs,
  sendInput,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'
import { destroyScratchWorktrees, ensureScratchRepo, WORKTREE_PREFIX } from './scratch.js'

// Creating and deleting worktrees (M2). Deletes only those created in the test repository with the test prefix.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
let conn: OrcaConnection
let repoId: string
let base: string

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  repoId = (await ensureScratchRepo(conn)).id
  base = (await defaultBaseRef(conn, repoId))!
})
afterAll(async () => void (conn && (await destroyScratchWorktrees(conn))))

const name = () => `${WORKTREE_PREFIX}${randomBytes(3).toString('hex')}`
const make = (n = name(), requestId: string = randomUUID(), replay = false) =>
  createWorktree(conn, { repoId, name: n, baseBranch: base, requestId, replay })
const ids = async () => (await listWorktrees(conn, repoId)).worktrees.map((w) => w.id)
const poll = (read: () => unknown) => expect.poll(read, { timeout: 25_000, interval: 300 })

/** Runs a command in that worktree's terminal. Leaves the terminal open. */
async function run(worktreeId: string, posix: string, windows: string) {
  const { terminal } = (await raw(conn, 'terminal.create', { worktree: `id:${worktreeId}` })) as {
    terminal: { handle: string; hostPlatform?: string }
  }
  await new Promise((r) => setTimeout(r, 2000))
  const line = terminal.hostPlatform === 'win32' ? windows : posix
  await sendInput(conn, terminal.handle, `${line}\r`, { id: 'krill-conformance', type: 'desktop' })
}

test('finds the base, and rechecking the same request still creates only one', { timeout: 60_000 }, async () => {
  expect(await searchBaseRefs(conn, repoId, base)).toContain(base)
  const [n, id] = [name(), randomUUID()]
  const made = await make(n, id)
  expect(made).toMatchObject({ branch: n, baseChanged: false })
  expect((await make(n, id, true)).id).toBe(made.id)
  expect((await ids()).filter((x) => x === made.id)).toHaveLength(1)
  expect(await atRiskFiles(conn, made.id)).toMatchObject({ count: 0, complete: true })
  expect(await removeWorktree(conn, { worktreeId: made.id, deleteBranch: true, force: false })).toMatchObject({
    state: 'removed',
    branch: 'deleted',
  })
  expect(await ids()).not.toContain(made.id)
})

test('does not delete without force when there are uncommitted files', { timeout: 90_000 }, async () => {
  const { id } = await make()
  await run(id, "printf 'x' > lost.txt", "Set-Content -Path lost.txt -Value 'x'")
  await poll(async () => (await orcaGit.status(conn, id)).changes.length).toBe(1)
  const refused = await removeWorktree(conn, { worktreeId: id, deleteBranch: false, force: false }).catch((e) => e)
  expect(refused).toMatchObject({ name: 'OrcaRpcError', method: 'worktree.rm' })
  console.log(`[refused] ${refused.code}: ${String(refused.message).replaceAll(id, '<id>').slice(0, 400)}`)
  expect(await ids()).toContain(id)
  expect((await orcaGit.status(conn, id)).changes).toHaveLength(1)
  expect(await removeWorktree(conn, { worktreeId: id, deleteBranch: true, force: true })).toMatchObject({
    state: 'removed',
    branch: 'deleted',
  })
  expect(await ids()).not.toContain(id)
})

test('files ignored by git are reported separately', { timeout: 90_000 }, async () => {
  const { id } = await make()
  await run(
    id,
    "printf '.env\\n.gitignore\\n' > .gitignore; printf 'A=1' > .env",
    "Set-Content -Path .gitignore -Value '.env','.gitignore'; Set-Content -Path .env -Value 'A=1'",
  )
  await poll(async () => (await atRiskFiles(conn, id)).paths).toEqual(expect.arrayContaining(['.env']))
  expect(await atRiskFiles(conn, id)).toMatchObject({ count: 2, complete: true })
  expect((await orcaGit.status(conn, id)).changes).toEqual([])
  // orca does not refuse because of these files, so Pitter checks first.
  const r = await removeWorktree(conn, { worktreeId: id, deleteBranch: true, force: false })
  expect(r.state).toBe('removed')
})

test('a branch with unmerged commits is kept even when asked to delete it', { timeout: 90_000 }, async () => {
  const w = await make()
  await run(w.id, 'git commit --allow-empty -m tidy-probe', 'git commit --allow-empty -m tidy-probe')
  const head = async () => (await orcaGit.status(conn, w.id)).head
  const first = await head()
  await poll(async () => (await head()) !== first).toBe(true)
  const tip = await head()
  expect(await removeWorktree(conn, { worktreeId: w.id, deleteBranch: true, force: false })).toMatchObject({
    state: 'removed',
    branch: 'kept',
  })
  expect(await searchBaseRefs(conn, repoId, w.branch)).toContain(w.branch)
  // Cleans up the leftover test branch.
  await raw(conn, 'worktree.forceDeleteBranch', {
    worktree: `id:${w.id}`,
    branchName: w.branch,
    expectedHead: tip,
  })
  expect(await searchBaseRefs(conn, repoId, w.branch)).not.toContain(w.branch)
})
