import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrcaRpcError, SendOutcomeUnknown, UnexpectedOrcaResponse } from '@pitter/orca-client'
import { afterEach, expect, test, vi } from 'vitest'
import type { GitStatus, RemovalCheck } from '@pitter/protocol'
import type { HostsService } from '../src/hosts/hosts-service.js'
import { WorktreeService } from '../src/git/worktree-service.js'
import { screen, startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig(...a: Parameters<typeof startTestServer>) {
  const t = await startTestServer(...a)
  close = t.server.close
  const headers = { ...t.auth, 'content-type': 'application/json' }
  const add = await fetch(`${t.server.url}/api/v1/hosts`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }),
  })
  const { id } = (await add.json()) as { id: string }
  const base = `${t.server.url}/api/v1/hosts/${id}/worktrees`
  const get = (path: string) => fetch(`${base}${path}`, { headers })
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const called = (method: string) => t.fake.agentCalls.filter((c) => c.method === method).map((c) => c.args)
  return { ...t, id, get, post, called }
}
const fresh = (over = {}) => ({ requestId: randomUUID(), repoId: 'repo-1', name: 'fix', baseBranch: 'main', ...over })

test('gives the default and the list of base branches', async () => {
  const { get, called } = await rig()
  expect(await (await get('/refs?repo=repo-1&query=ma')).json()).toEqual({
    defaultRef: 'main',
    refs: ['main', 'origin/main'],
  })
  expect(called('searchBaseRefs')).toEqual([['repo-1', 'ma']])
  expect((await get('/refs')).status).toBe(400)
})

test('creates a worktree and tells that the list changed', async () => {
  const { post, called, server, id } = await rig()
  const s = await screen(server.url)
  const body = fresh()
  const r = await post('', body)
  expect(r.status).toBe(201)
  expect(await r.json()).toEqual({ worktreeId: 'wt-new', branch: 'fix', setupSkipped: false, baseChanged: false })
  expect(called('createWorktree')).toEqual([[{ ...body, replay: false }]])
  await vi.waitFor(() => expect(s.ofType('tree.changed').map((m) => m.hostId)).toContain(id))
  s.ws.close()
})

test('a name that could be read as a git option, or an empty one, is not sent to orca', async () => {
  const { post, called } = await rig()
  for (const bad of [{ name: '' }, { name: '  ' }, { name: '-f' }, { baseBranch: '--all' }, { requestId: 'x' }])
    expect((await post('', fresh(bad))).status).toBe(400)
  expect(called('createWorktree')).toEqual([])
})

test('when only checking, passes replay, and says so when there is no record', async () => {
  const seen: boolean[] = []
  const { post } = await rig({
    createWorktree: async (_c, a) => {
      seen.push(a.replay)
      throw new OrcaRpcError('worktree.create', 'retry_not_replayable', 'no record')
    },
  })
  const r = await post('', fresh({ replay: true }))
  expect([r.status, ((await r.json()) as { code: string }).code]).toEqual([409, 'request_gone'])
  expect(seen).toEqual([true])
})

test('outcome_unknown when it is unknown whether it was created', async () => {
  const errors = [
    new SendOutcomeUnknown('worktree.create', new Error('closed')),
    new UnexpectedOrcaResponse('worktree.create', {}, []),
  ]
  for (const e of errors) {
    const { post, server } = await rig({ createWorktree: () => Promise.reject(e) })
    expect(((await (await post('', fresh())).json()) as { code: string }).code).toBe('outcome_unknown')
    await server.close()
    close = undefined
  }
})

const clean: GitStatus = {
  branch: 'fix',
  head: 'a'.repeat(40),
  hasUpstream: true,
  ahead: 0,
  behind: 0,
  changes: [],
  operation: 'unknown',
}
const edited = (path: string) => ({ path, status: 'M' as const, area: 'unstaged' as const })

/** A device with a worktree wt-2 that can be deleted. The test changes the git state and file contents. */
async function removal(over: Parameters<typeof startTestServer>[0] = {}, dataDir?: string) {
  const git = { status: clean, text: 'one' }
  const orca = {
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [
        { id: 'wt-1', repoId: 'repo-1', branch: 'main', path: '/p/krill', isMain: true },
        { id: 'wt-2', repoId: 'repo-1', branch: 'fix', path: '/p/fix', isMain: false },
      ],
    }),
    ...over,
  }
  const r = await rig(orca as Parameters<typeof rig>[0], dataDir ? { dataDir } : {})
  r.fake.deps.git = {
    ...r.fake.deps.git,
    status: async () => git.status,
    diff: async () => ({ kind: 'text', original: '', modified: git.text }),
  }
  const check = async () => (await (await r.get('/removal?worktree=wt-2')).json()) as RemovalCheck
  const remove = (
    token: string,
    more: { worktree?: string; force?: boolean; deleteBranch?: boolean; merged?: boolean } = {},
  ) => r.post('/remove', { worktree: 'wt-2', token, deleteBranch: false, force: false, ...more })
  return { ...r, git, check, remove }
}
const removed = (force: boolean, deleteBranch = false) => [[{ worktreeId: 'wt-2', deleteBranch, force }]]

test('when nothing would be lost, deletes without force and tells that the list changed', async () => {
  const { check, remove, called, server, id } = await removal()
  const s = await screen(server.url)
  const c = await check()
  expect(c).toMatchObject({ name: 'fix', branch: 'fix', changes: 0, unpushed: 0, sessions: 0, terminals: 0 })
  const r = await remove(c.token)
  expect([r.status, await r.json()]).toEqual([200, { state: 'removed', branch: 'kept', scriptSkipped: false }])
  expect(called('removeWorktree')).toEqual(removed(false))
  await vi.waitFor(() => expect(s.ofType('tree.changed').map((m) => m.hostId)).toContain(id))
  s.ws.close()
})

test('when any of the file count, files, content or commit changed after the confirmation, does not delete and gives the new state', async () => {
  const { check, remove, called, git } = await removal()
  git.status = { ...clean, changes: [edited('a.ts')] }
  for (const change of [
    () => (git.status = { ...git.status, changes: [edited('a.ts'), edited('b.ts')] }),
    () => (git.status = { ...git.status, changes: [edited('a.ts'), edited('c.ts')] }),
    () => (git.text = 'two'),
    () => (git.status = { ...git.status, head: 'b'.repeat(40) }),
  ]) {
    const { token } = await check()
    change()
    const r = await remove(token, { force: true })
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ code: 'conflict', message: expect.any(String), check: await check() })
  }
  expect(called('removeWorktree')).toEqual([])
})

test('refuses when force is needed but missing, and passes it to orca when given', async () => {
  const { check, remove, called, git } = await removal()
  git.status = { ...clean, changes: [edited('a.ts')] }
  const { token } = await check()
  expect((await remove(token)).status).toBe(400)
  expect(called('removeWorktree')).toEqual([])
  expect((await remove(token, { force: true })).status).toBe(200)
  expect(called('removeWorktree')).toEqual(removed(true))
})

test('files that exist only in this folder need a confirmation, but force is not passed to orca', async () => {
  const { check, remove, called } = await removal({
    atRiskFiles: async () => ({ count: 1, samples: ['.env'], paths: ['.env'], complete: true }),
  })
  const { token, localOnly } = await check()
  expect(localOnly).toEqual({ count: 1, samples: ['.env'], complete: true })
  expect((await remove(token)).status).toBe(400)
  expect((await remove(token, { force: true })).status).toBe(200)
  expect(called('removeWorktree')).toEqual(removed(false))
})

test('force is needed when the change list is not complete', async () => {
  const { check, remove, git } = await removal()
  git.status = { ...clean, incomplete: true }
  expect((await remove((await check()).token)).status).toBe(400)
})

test('force is needed when files that exist only in the folder could not be read', async () => {
  const { check, remove } = await removal({ atRiskFiles: () => Promise.reject(new Error('no method')) })
  const { token, localOnly } = await check()
  expect(localOnly).toBeNull()
  expect((await remove(token)).status).toBe(400)
})

test('unpushed commits need force only when the branch is deleted too', async () => {
  const { check, remove, git, called } = await removal()
  git.status = { ...clean, hasUpstream: false }
  const { token, unpushed } = await check()
  expect(unpushed).toBeNull()
  expect((await remove(token, { deleteBranch: true })).status).toBe(400)
  expect((await remove(token)).status).toBe(200)
  expect(called('removeWorktree')).toEqual(removed(false))
})

test('the main worktree and worktrees not in the list cannot be deleted', async () => {
  const { get, remove, called } = await removal()
  expect((await get('/removal?worktree=wt-1')).status).toBe(400)
  expect((await get('/removal?worktree=gone')).status).toBe(404)
  expect((await remove('x', { worktree: 'wt-1', force: true })).status).toBe(400)
  expect((await remove('x', { worktree: 'gone', force: true })).status).toBe(404)
  expect(called('removeWorktree')).toEqual([])
})

test('outcome_unknown when it is unknown whether it was deleted, and it is not called again', async () => {
  const removeWorktree = vi.fn(() => Promise.reject(new SendOutcomeUnknown('worktree.rm', new Error('closed'))))
  const { check, remove } = await removal({ removeWorktree })
  const r = await remove((await check()).token)
  expect(((await r.json()) as { code: string }).code).toBe('outcome_unknown')
  expect(removeWorktree).toHaveBeenCalledTimes(1)
})

test('closes the daemon terminals of that folder first and then deletes', async () => {
  const { fake } = await removal()
  const order: string[] = []
  const terminals = [
    { id: 'krill:s1', title: 'PowerShell' },
    { id: 'term-9', title: 'zsh' },
  ]
  const wt = { id: 'wt-2', branch: 'fix', isMain: false, displayName: 'fix', terminals }
  const hosts = {
    tree: async () => [{ id: 'repo-1', name: 'krill', worktrees: [wt] }],
    connection: () => ({}),
    openAgents: async () => ({ agents: [], truncated: false }),
    emit: () => true,
  } as unknown as HostsService
  const deps = {
    ...fake.deps,
    removeWorktree: async () => {
      order.push('rm')
      return { state: 'removed' as const, branch: 'kept' as const, scriptSkipped: false }
    },
  }
  const service = new WorktreeService(
    hosts,
    deps,
    { close: async (_h, id) => void order.push(id) },
    { dropWorktree: (_h, id) => void order.push(`notes:${id}`) },
  )
  const { token, terminals: count } = await service.checkRemoval('h1', 'wt-2')
  expect(count).toBe(2)
  await service.remove('h1', { worktree: 'wt-2', token, deleteBranch: false, force: false })
  expect(order).toEqual(['krill:s1', 'rm', 'notes:wt-2'])
})

test('a new worktree tells the project base apart from the Git default branch', async () => {
  const { get } = await rig({
    listRepos: async () => [{ id: 'repo-1', path: '/p', name: 'krill', hidden: false, worktreeBaseRef: 'release' }],
  })
  expect(await (await get('/refs?repo=repo-1&query=')).json()).toMatchObject({
    projectRef: 'release',
    defaultRef: 'main',
  })
})

test('when the confirmed value of the setup command differs, stops before creating, and checking what was already created still works', async () => {
  const { post, called } = await rig()
  const setup = { decision: 'run', approvedSetupHash: 'b'.repeat(64), revision: 'a'.repeat(64) }
  for (const bad of [
    { ...setup, revision: 'c'.repeat(64) },
    { ...setup, approvedSetupHash: 'd'.repeat(64) },
    { ...setup, command: 'echo extra' },
  ]) {
    expect((await post('', fresh({ setup: bad }))).status).toBe(400)
  }
  expect(called('createWorktree')).toHaveLength(0)
  for (const body of [
    fresh({ setup }),
    fresh({ setup: 'skip' }),
    fresh({ setup: { ...setup, revision: 'd'.repeat(64) }, replay: true }),
  ]) {
    expect((await post('', body)).status).toBe(201)
  }
  expect(called('createWorktree')).toHaveLength(3)
})

test('a pin request changes only the pin of a worktree in the list and refreshes the list', async () => {
  const { post, called, server, id } = await rig()
  const s = await screen(server.url)
  for (const body of [
    { worktree: 'wt-1', pinned: 'yes' },
    { worktree: 'wt-1', pinned: true, displayName: 'rename' },
  ])
    expect((await post('/pin', body)).status).toBe(400)
  expect((await post('/pin', { worktree: 'gone', pinned: true })).status).toBe(404)
  expect(called('pinWorktree')).toEqual([])
  for (const pinned of [true, false]) {
    expect(await (await post('/pin', { worktree: 'wt-1', pinned })).json()).toEqual({ pinned })
    await vi.waitFor(() =>
      expect(s.ofType('tree.changed').filter((m) => m.hostId === id).length).toBeGreaterThanOrEqual(pinned ? 1 : 2),
    )
  }
  expect(called('pinWorktree')).toEqual([
    ['wt-1', true],
    ['wt-1', false],
  ])
  s.ws.close()
})

const merged = { deleteBranch: true, merged: true }
const server = (port: number, pid: number, worktreeId = 'wt-2') => ({
  id: `p${port}`,
  port,
  pid,
  url: `http://localhost:${port}`,
  kind: 'workspace' as const,
  owner: { worktreeId, name: 'x' },
})

test('cleanup candidates are only those in the list, without the main worktree', async () => {
  const of = (worktreeId: string) => ({ worktreeId, repo: 'krill', name: worktreeId, branch: worktreeId })
  const { get } = await removal({ mergedWorktrees: async () => ['wt-1', 'wt-2', 'gone'].map(of) })
  expect(await (await get('/merged')).json()).toEqual([of('wt-2')])
})

test('merged work is deleted without force to orca, branch included, even without a remote branch, and its commit is written down', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-tidy-'))
  const { check, remove, called, git, id } = await removal({}, dataDir)
  git.status = { ...clean, hasUpstream: false }
  expect((await remove((await check()).token, merged)).status).toBe(200)
  expect(called('removeWorktree')).toEqual(removed(false, true))
  const line = JSON.parse(readFileSync(join(dataDir, 'removed-branches.jsonl'), 'utf8')) as object
  expect(line).toMatchObject({ hostId: id, repoId: 'repo-1', branch: 'fix', head: clean.head })
})

test('even merged work is not deleted, with force either, when it has uncommitted changes or a detached HEAD', async () => {
  const { check, remove, called, git } = await removal()
  for (const bad of [{ changes: [edited('a.ts')] }, { incomplete: true as const }, { branch: null }]) {
    git.status = { ...clean, ...bad }
    expect((await remove((await check()).token, { ...merged, force: true })).status).toBe(400)
  }
  expect(called('removeWorktree')).toEqual([])
  expect(called('machine.stopPort')).toEqual([])
})

test('ends only the servers of that folder, once per process, and tells which ports could not be ended', async () => {
  const r = await removal()
  r.fake.deps.machine = {
    ...r.fake.deps.machine,
    ports: async () => ({ ports: [server(1, 10), server(2, 10), server(3, 11), server(4, 12, 'wt-1')] }),
    stopPort: async (_c, a) => {
      r.fake.agentCalls.push({ method: 'machine.stopPort', args: [a] })
      return a.pid === 10 ? { state: 'stopped' } : { state: 'refused', reason: 'changed' }
    },
  }
  const c = await r.check()
  expect(c.servers).toBe(3)
  expect(await (await r.remove(c.token, merged)).json()).toMatchObject({ state: 'removed', portsLeft: [3] })
  expect(r.called('machine.stopPort')).toEqual([[{ pid: 10, port: 1 }], [{ pid: 11, port: 3 }]])
})
