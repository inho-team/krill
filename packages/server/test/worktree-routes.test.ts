import { randomUUID } from 'node:crypto'
import { OrcaRpcError, SendOutcomeUnknown, UnexpectedOrcaResponse } from '@krill/orca-client'
import { afterEach, expect, test, vi } from 'vitest'
import { screen, startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig(over: Parameters<typeof startTestServer>[0] = {}) {
  const t = await startTestServer(over)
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
