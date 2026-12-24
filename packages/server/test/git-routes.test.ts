import { OrcaRpcError } from '@krill/orca-client'
import { afterEach, expect, test } from 'vitest'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

const A = 'a'.repeat(40)
const WT = 'repo::/p/krill wt#1'

async function rig(over: Parameters<typeof startTestServer>[0] = {}) {
  const t = await startTestServer(over)
  close = t.server.close
  const add = await fetch(`${t.server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }),
  })
  const host = (await add.json()) as { id: string }
  const base = `${t.server.url}/api/v1/hosts/${host.id}`
  const get = (path: string) => fetch(`${base}${path}`, { headers: t.auth })
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { ...t.auth, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { ...t, get, post }
}

test('git status passes the decoded worktree id to orca', async () => {
  const { get, fake } = await rig()
  const r = await get(`/git/status?worktree=${encodeURIComponent(WT)}`)
  expect(r.status).toBe(200)
  expect(await r.json()).toMatchObject({ branch: 'main', changes: [] })
  expect(fake.agentCalls).toContainEqual({ method: 'git.status', args: [WT] })
})

test('missing worktree is a bad request', async () => {
  const { get } = await rig()
  const r = await get('/git/status')
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'bad_request' })
})

test('history, branches, diff and files go to orca with their options', async () => {
  const { get, fake } = await rig()
  const w = encodeURIComponent(WT)
  expect((await get(`/git/history?worktree=${w}&limit=30&all=1`)).status).toBe(200)
  expect((await get(`/git/branches?worktree=${w}`)).status).toBe(200)
  expect((await get(`/git/diff?worktree=${w}&path=${encodeURIComponent('docs/한글 #1.md')}&staged=1`)).status).toBe(200)
  expect((await get(`/files/list?worktree=${w}&path=docs`)).status).toBe(200)
  expect((await get(`/files/read?worktree=${w}&path=${encodeURIComponent('a b.md')}`)).status).toBe(200)
  expect(fake.agentCalls.filter((c) => c.method.startsWith('git.') || c.method.startsWith('files.'))).toEqual([
    { method: 'git.history', args: [WT, { limit: 30, all: true }] },
    { method: 'git.branches', args: [WT] },
    { method: 'git.diff', args: [WT, 'docs/한글 #1.md', true] },
    { method: 'files.list', args: [WT, 'docs'] },
    { method: 'files.read', args: [WT, 'a b.md'] },
  ])
})

test('valid action reaches orca and returns its result', async () => {
  const { post, fake } = await rig()
  const r = await post('/git/action', { worktree: WT, action: { op: 'revert', commitId: A } })
  expect(r.status).toBe(200)
  expect(await r.json()).toEqual({ ok: true })
  expect(fake.agentCalls).toContainEqual({ method: 'git.act', args: [WT, { op: 'revert', commitId: A }] })
})

test('invalid action is a bad request and does not reach orca', async () => {
  const { post, fake } = await rig()
  const r = await post('/git/action', { worktree: WT, action: { op: 'reset', mode: 'hard' } })
  expect(r.status).toBe(400)
  const r2 = await post('/git/action', { worktree: WT, action: { op: 'commit', message: '   ' } })
  expect(r2.status).toBe(400)
  expect(fake.agentCalls.some((c) => c.method === 'git.act')).toBe(false)
})

test('orca refusal comes back as orca_error with the method', async () => {
  const { post } = await rig({
    git: {
      ...(await import('./fake-orca.js')).fakeOrca().deps.git,
      act: async () => {
        throw new OrcaRpcError('git.switchBranch', 'runtime_error', 'Commit or discard 2 changed files')
      },
    },
  })
  const r = await post('/git/action', { worktree: WT, action: { op: 'switch', name: 'main', kind: 'local' } })
  expect(r.status).toBe(502)
  expect(await r.json()).toMatchObject({ code: 'orca_error', orcaMethod: 'git.switchBranch' })
})

test('unknown host is 404', async () => {
  const { server, auth } = await rig()
  const r = await fetch(`${server.url}/api/v1/hosts/nope/git/status?worktree=x`, { headers: auth })
  expect(r.status).toBe(404)
})

test('compare uses the chosen base, else the repository default', async () => {
  const { get, fake } = await rig({ defaultBaseRef: async () => 'develop' })
  expect(await (await get('/git/compare?worktree=wt-1')).json()).toMatchObject({ state: 'ready', base: 'develop' })
  expect(await (await get('/git/compare?worktree=wt-1&base=origin%2Fmain')).json()).toMatchObject({
    base: 'origin/main',
  })
  expect(fake.agentCalls.filter((c) => c.method === 'git.compare').map((c) => c.args[1])).toEqual([
    'develop',
    'origin/main',
  ])
})

test('compare asks for a base when the repository has no default', async () => {
  const { get, fake } = await rig({ defaultBaseRef: async () => null })
  expect(await (await get('/git/compare?worktree=wt-1')).json()).toEqual({
    state: 'blocked',
    base: null,
    reason: 'no-base',
  })
  expect(fake.agentCalls.some((c) => c.method === 'git.compare')).toBe(false)
})

test('compare diff opens a file only at full commit ids', async () => {
  const { get, fake } = await rig()
  const at = `mergeBase=${A}&head=${'b'.repeat(40)}`
  expect((await get(`/git/compare/diff?worktree=wt-1&path=b.md&oldPath=a.md&${at}`)).status).toBe(200)
  expect(fake.agentCalls).toContainEqual({
    method: 'git.compareDiff',
    args: ['wt-1', { path: 'b.md', oldPath: 'a.md', mergeBase: A, head: 'b'.repeat(40) }],
  })
  expect((await get('/git/compare/diff?worktree=wt-1&path=b.md&mergeBase=main&head=HEAD')).status).toBe(400)
})
