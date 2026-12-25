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

test('기준 브랜치의 기본값과 목록을 준다', async () => {
  const { get, called } = await rig()
  expect(await (await get('/refs?repo=repo-1&query=ma')).json()).toEqual({
    defaultRef: 'main',
    refs: ['main', 'origin/main'],
  })
  expect(called('searchBaseRefs')).toEqual([['repo-1', 'ma']])
  expect((await get('/refs')).status).toBe(400)
})

test('워크트리를 만들고 목록이 바뀌었다고 알린다', async () => {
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

test('git 옵션으로 읽히거나 빈 이름은 orca에 보내지 않는다', async () => {
  const { post, called } = await rig()
  for (const bad of [{ name: '' }, { name: '  ' }, { name: '-f' }, { baseBranch: '--all' }, { requestId: 'x' }])
    expect((await post('', fresh(bad))).status).toBe(400)
  expect(called('createWorktree')).toEqual([])
})

test('확인만 할 때는 replay를 넘기고, 기록이 없으면 그렇다고 답한다', async () => {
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

test('만들었는지 모르면 outcome_unknown이다', async () => {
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

/** 지울 수 있는 워크트리 wt-2가 있는 기기. git 상태와 파일 내용은 시험이 바꾼다. */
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

test('잃을 것이 없으면 force 없이 지우고 목록이 바뀌었다고 알린다', async () => {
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

test('확인한 뒤 파일 수, 파일, 내용, 커밋 가운데 하나라도 바뀌면 지우지 않고 새 상태를 준다', async () => {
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

test('force가 필요한데 없으면 거절하고, 있으면 orca에 넘긴다', async () => {
  const { check, remove, called, git } = await removal()
  git.status = { ...clean, changes: [edited('a.ts')] }
  const { token } = await check()
  expect((await remove(token)).status).toBe(400)
  expect(called('removeWorktree')).toEqual([])
  expect((await remove(token, { force: true })).status).toBe(200)
  expect(called('removeWorktree')).toEqual(removed(true))
})

test('이 폴더에만 있는 파일은 확인받지만 orca에는 force를 넘기지 않는다', async () => {
  const { check, remove, called } = await removal({
    atRiskFiles: async () => ({ count: 1, samples: ['.env'], paths: ['.env'], complete: true }),
  })
  const { token, localOnly } = await check()
  expect(localOnly).toEqual({ count: 1, samples: ['.env'], complete: true })
  expect((await remove(token)).status).toBe(400)
  expect((await remove(token, { force: true })).status).toBe(200)
  expect(called('removeWorktree')).toEqual(removed(false))
})

test('변경 목록이 전부가 아니면 force가 필요하다', async () => {
  const { check, remove, git } = await removal()
  git.status = { ...clean, incomplete: true }
  expect((await remove((await check()).token)).status).toBe(400)
})

test('폴더에만 있는 파일을 읽지 못하면 force가 필요하다', async () => {
  const { check, remove } = await removal({ atRiskFiles: () => Promise.reject(new Error('no method')) })
  const { token, localOnly } = await check()
  expect(localOnly).toBeNull()
  expect((await remove(token)).status).toBe(400)
})

test('푸시하지 않은 커밋은 브랜치도 지울 때만 force가 필요하다', async () => {
  const { check, remove, git, called } = await removal()
  git.status = { ...clean, hasUpstream: false }
  const { token, unpushed } = await check()
  expect(unpushed).toBeNull()
  expect((await remove(token, { deleteBranch: true })).status).toBe(400)
  expect((await remove(token)).status).toBe(200)
  expect(called('removeWorktree')).toEqual(removed(false))
})

test('본 워크트리와 목록에 없는 워크트리는 지울 수 없다', async () => {
  const { get, remove, called } = await removal()
  expect((await get('/removal?worktree=wt-1')).status).toBe(400)
  expect((await get('/removal?worktree=gone')).status).toBe(404)
  expect((await remove('x', { worktree: 'wt-1', force: true })).status).toBe(400)
  expect((await remove('x', { worktree: 'gone', force: true })).status).toBe(404)
  expect(called('removeWorktree')).toEqual([])
})

test('지웠는지 모르면 outcome_unknown이고 다시 부르지 않는다', async () => {
  const removeWorktree = vi.fn(() => Promise.reject(new SendOutcomeUnknown('worktree.rm', new Error('closed'))))
  const { check, remove } = await removal({ removeWorktree })
  const r = await remove((await check()).token)
  expect(((await r.json()) as { code: string }).code).toBe('outcome_unknown')
  expect(removeWorktree).toHaveBeenCalledTimes(1)
})

test('그 폴더의 데몬 터미널을 먼저 닫고 지운다', async () => {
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

test('새 워크트리에서 프로젝트 기준과 Git 기본 브랜치를 구별한다', async () => {
  const { get } = await rig({
    listRepos: async () => [{ id: 'repo-1', path: '/p', name: 'krill', hidden: false, worktreeBaseRef: 'release' }],
  })
  expect(await (await get('/refs?repo=repo-1&query=')).json()).toMatchObject({
    projectRef: 'release',
    defaultRef: 'main',
  })
})

test('준비 명령의 확인 값이 달라지면 만들기 전에 중단하고 이미 만든 내역 확인은 유지한다', async () => {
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

test('고정 요청은 목록에 있는 워크트리의 고정 여부만 바꾸고 목록을 갱신한다', async () => {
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

test('정리 후보는 목록에 있는 것만 주고 본 워크트리는 뺀다', async () => {
  const of = (worktreeId: string) => ({ worktreeId, repo: 'krill', name: worktreeId, branch: worktreeId })
  const { get } = await removal({ mergedWorktrees: async () => ['wt-1', 'wt-2', 'gone'].map(of) })
  expect(await (await get('/merged')).json()).toEqual([of('wt-2')])
})

test('병합된 작업은 원격 브랜치가 없어도 orca에 force 없이 브랜치까지 지우고 커밋을 적어 둔다', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-tidy-'))
  const { check, remove, called, git, id } = await removal({}, dataDir)
  git.status = { ...clean, hasUpstream: false }
  expect((await remove((await check()).token, merged)).status).toBe(200)
  expect(called('removeWorktree')).toEqual(removed(false, true))
  const line = JSON.parse(readFileSync(join(dataDir, 'removed-branches.jsonl'), 'utf8')) as object
  expect(line).toMatchObject({ hostId: id, repoId: 'repo-1', branch: 'fix', head: clean.head })
})

test('병합된 작업이라도 커밋하지 않은 변경이나 분리된 HEAD가 있으면 force여도 지우지 않는다', async () => {
  const { check, remove, called, git } = await removal()
  for (const bad of [{ changes: [edited('a.ts')] }, { incomplete: true as const }, { branch: null }]) {
    git.status = { ...clean, ...bad }
    expect((await remove((await check()).token, { ...merged, force: true })).status).toBe(400)
  }
  expect(called('removeWorktree')).toEqual([])
  expect(called('machine.stopPort')).toEqual([])
})

test('그 폴더의 서버만 프로세스마다 한 번 끝내고, 끝내지 못한 포트를 알린다', async () => {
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
