import { execFileSync } from 'node:child_process'
import type { ReviewCheck } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { closeTerminal, orcaGit, orcaReviews, sendInput, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'
import { WORKTREE_PREFIX } from './scratch.js'

// Checks the orca RPCs used for PRs and CI in a private repository reserved for tests. Pushes branches and PRs only to this repository,
// and at the end closes the PR and deletes the branch and test worktree. This computer's gh must have access to the repository.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const REMOTE = 'inho-team/pitter-conformance'
const NAME = REMOTE.split('/')[1]!

type Repo = { id: string; path: string }
type Worktree = { id: string; path: string; isMainWorktree: boolean }
let conn: OrcaConnection
let repoId: string
let worktree: Worktree
let terminal: string | undefined
let number: number | undefined
let win = false
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const last = (path: string) => path.replace(/\\/g, '/').split('/').at(-1)

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  const find = async () =>
    ((await raw(conn, 'repo.list', {})) as { repos: Repo[] }).repos.find((r) => last(r.path) === NAME)
  if (!(await find())) {
    const { parentPath } = (await raw(conn, 'repo.defaultCreateParent')) as { parentPath: string }
    await raw(conn, 'repo.clone', { url: `https://github.com/${REMOTE}.git`, destination: parentPath })
    await raw(conn, 'repo.setHidden', { repo: `id:${(await find())!.id}`, hidden: true })
  }
  repoId = (await find())!.id
  const name = `${WORKTREE_PREFIX}pr-${Date.now().toString(36)}`
  worktree = (
    (await raw(conn, 'worktree.create', { repo: `id:${repoId}`, name, setup: 'skip' })) as { worktree: Worktree }
  ).worktree
}, 60_000)

afterAll(async () => {
  if (number !== undefined) {
    console.log(`Closing test PR: ${REMOTE}#${number}`)
    execFileSync('gh', ['pr', 'close', String(number), '--repo', REMOTE, '--delete-branch'])
  }
  if (terminal) await closeTerminal(conn, terminal).catch(() => undefined)
  if (!worktree || worktree.isMainWorktree || !last(worktree.path)!.startsWith(WORKTREE_PREFIX)) return
  console.log(`Deleting test worktree: ${last(worktree.path)}`)
  await raw(conn, 'worktree.rm', { worktree: `id:${worktree.id}`, force: true, deleteBranch: true })
}, 60_000)

test('creates a PR, reads the failed check and reruns it', async () => {
  expect(await orcaReviews.repo(conn, repoId)).toMatchObject({ owner: 'inho-team', repo: NAME })
  const eligible = async () => {
    const status = await orcaGit.status(conn, worktree.id)
    const r = await orcaReviews.eligibility(conn, { repoId, worktreeId: worktree.id, branch: status.branch!, status })
    return { ...r, status }
  }
  const before = await eligible()
  expect(before).toMatchObject({ provider: 'github', block: 'no_upstream', review: null, base: 'origin/main' })
  const branch = before.status.branch!
  // Only a remote branch can be the base of a rebase.
  expect(await orcaGit.act(conn, worktree.id, { op: 'rebaseOnto', base: 'origin/main' })).toEqual({ ok: true })
  await expect(orcaGit.act(conn, worktree.id, { op: 'rebaseOnto', base: 'main' })).rejects.toThrow('remote base branch')

  const made = (await raw(conn, 'terminal.create', { worktree: `id:${worktree.id}`, title: 'krill-pr' })) as {
    terminal: { handle: string; hostPlatform?: string }
  }
  terminal = made.terminal.handle
  win = made.terminal.hostPlatform === 'win32'
  await sleep(1500)
  await sendInput(conn, terminal, win ? 'Set-Content -Path greeting.txt -Value bye\r' : 'echo bye > greeting.txt\r', {
    id: 'krill-conformance',
    type: 'desktop',
  })
  for (let i = 0; i < 40 && !(await orcaGit.status(conn, worktree.id)).changes.length; i++) await sleep(250)
  expect((await eligible()).block).toBe('dirty')
  await orcaGit.act(conn, worktree.id, { op: 'stage', paths: ['greeting.txt'] })
  await orcaGit.act(conn, worktree.id, { op: 'commit', message: 'test: break the greeting' })
  await orcaGit.act(conn, worktree.id, { op: 'push' })
  try {
    const ready = await eligible()
    const input = { repoId, worktreeId: worktree.id, branch, base: 'main', title: 'test PR', body: '', draft: false }
    if (ready.block === 'auth_required') {
      // A device not logged in to gh. Creating must be blocked for the same reason.
      expect(await orcaReviews.create(conn, input)).toMatchObject({ state: 'failed', reason: 'auth_required' })
      await expect(orcaReviews.forBranch(conn, { repoId, branch, head: ready.status.head })).rejects.toThrow(/auth/)
      return
    }
    expect(ready).toMatchObject({ block: null, lookup: 'not_found' })
    const created = await orcaReviews.create(conn, input)
    if (created.state !== 'created') throw new Error(`Could not create the PR: ${JSON.stringify(created)}`)
    number = created.number
    expect(await orcaReviews.create(conn, input)).toEqual({ state: 'exists', number, url: created.url })
    expect(await eligible()).toMatchObject({ block: 'existing_review', review: { number } })
    const pr = await orcaReviews.forBranch(conn, { repoId, branch, head: ready.status.head, fresh: true })
    expect(pr).toMatchObject({ number, title: 'test PR', state: 'open', head: ready.status.head })

    const at = { repoId, number: number!, head: pr!.head, repo: pr!.repo }
    let checks: ReviewCheck[] = []
    for (let i = 0; i < 30; i++) {
      checks = await orcaReviews.checks(conn, { ...at, fresh: true })
      if (checks.length >= 2 && checks.every((c) => c.status === 'completed')) break
      await sleep(4000)
    }
    expect(checks.map((c) => [c.name, c.conclusion]).sort()).toEqual([
      ['greeting', 'failure'],
      ['pass', 'success'],
    ])
    const failed = checks.find((c) => c.name === 'greeting')!
    const details = await orcaReviews.check(conn, { repoId, ...failed, repo: pr!.repo })
    expect(JSON.stringify(details)).toContain('greeting.txt must say hello but says bye')
    expect(details!.jobs.flatMap((j) => j.failedSteps)).toContain('check greeting')
    expect(await orcaReviews.rerun(conn, at)).toBeGreaterThan(0)
  } finally {
    // A branch pushed without a PR is deleted here. With a PR, it is deleted on closing.
    if (number === undefined && branch.includes(WORKTREE_PREFIX)) {
      console.log(`Deleting test branch: ${branch}`)
      execFileSync('gh', ['api', '-X', 'DELETE', `repos/${REMOTE}/git/refs/heads/${branch}`])
    }
  }
}, 240_000)
