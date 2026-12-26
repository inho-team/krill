import { beforeEach, expect, test, vi } from 'vitest'

const calls: { method: string; params: Record<string, unknown> }[] = []
let reply: unknown
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrca: async (
    _c: unknown,
    method: string,
    params: Record<string, unknown>,
    shape: { parse(v: unknown): unknown },
  ) => {
    calls.push({ method, params })
    return shape.parse(reply)
  },
}))
const { orcaReviews } = await import('../src/reviews.js')

const conn = {} as never
const info = { number: 7, title: 't', state: 'open', url: 'https://github.com/me/app/pull/7', status: 'failure' }
const input = { repoId: 'r', worktreeId: 'w', branch: 'b', base: 'main', title: 't', body: '', draft: true }
beforeEach(() => {
  calls.length = 0
})

test('reads PR responses of new and old orca versions into the same shape', async () => {
  const want = { number: 7, title: 't', state: 'open', url: info.url, checks: 'failure', head: 'abc' }
  const read = () => orcaReviews.forBranch(conn, { repoId: 'r', branch: 'b', head: null })
  reply = { review: { ...info, headSha: 'abc' }, readOutcome: 'found' }
  expect(await read()).toEqual(want)
  reply = { ...info, headSha: 'abc' }
  expect(await read()).toEqual(want)
  reply = { review: null, readOutcome: 'not_found' }
  expect(await read()).toBeNull()
  reply = null
  expect(await read()).toBeNull()
})

test('a block reason never seen before, or a block without a reason, is unknown', async () => {
  const status = { changes: [], hasUpstream: true, ahead: 0, behind: 0, head: null } as never
  const read = () => orcaReviews.eligibility(conn, { repoId: 'r', worktreeId: 'w', branch: 'b', status })
  const r = { provider: 'github', review: null, reviewLookupOutcome: 'not_found' }
  for (const [canCreate, blockedReason, block] of [
    [true, null, null],
    [false, null, 'unknown'],
    [false, 'moon_phase', 'unknown'],
    [false, 'dirty', 'dirty'],
  ]) {
    reply = { ...r, canCreate, blockedReason }
    expect((await read()).block).toBe(block)
  }
})

test('does not turn an answer that leaves creation unknown into a failure', async () => {
  const fail = (code: string, over = {}) => ({ ok: false, code, error: 'e', ...over })
  for (const [r, want] of [
    [
      { ok: true, number: 7, url: info.url },
      { state: 'created', number: 7, url: info.url },
    ],
    [
      fail('already_exists', { existingReview: { number: 7, url: info.url } }),
      { state: 'exists', number: 7, url: info.url },
    ],
    [fail('timeout'), { state: 'unknown' }],
    [fail('unknown_completion'), { state: 'unknown' }],
    [fail('auth_required'), { state: 'failed', reason: 'auth_required', message: 'e' }],
    [
      fail('validation', { reason: 'base_not_on_remote' }),
      { state: 'failed', reason: 'base_not_on_remote', message: 'e' },
    ],
    [fail('unknown'), { state: 'failed', reason: 'unknown', message: 'e' }],
  ]) {
    reply = r
    expect(await orcaReviews.create(conn, input)).toEqual(want)
  }
})

test('picks only failed steps and marks checks of an old commit', async () => {
  reply = [{ name: 'a', status: 'completed', conclusion: 'success', url: null, notLatestCommitSha: 'old' }]
  expect(await orcaReviews.checks(conn, { repoId: 'r', number: 7 })).toMatchObject([{ name: 'a', stale: true }])
  const step = (name: string, conclusion: string | null) => ({ name, conclusion })
  reply = {
    name: 'a',
    title: null,
    summary: null,
    text: null,
    annotations: [{ path: 'x', startLine: 3, message: 'm' }],
    jobs: [
      { name: 'j', conclusion: 'failure', logTail: 'log', steps: [step('ok', 'success'), step('bad', 'failure')] },
    ],
  }
  expect(await orcaReviews.check(conn, { repoId: 'r', name: 'a', url: null })).toMatchObject({
    annotations: [{ path: 'x', line: 3, message: 'm' }],
    jobs: [{ name: 'j', failedSteps: ['bad'], log: 'log' }],
  })
})

test('reruns only failed checks, and raises an error if refused', async () => {
  reply = { ok: true, count: 2 }
  expect(await orcaReviews.rerun(conn, { repoId: 'r', number: 7 })).toBe(2)
  expect(calls[0]!.params).toMatchObject({ prNumber: 7, failedOnly: true })
  reply = { ok: false, error: 'not allowed' }
  await expect(orcaReviews.rerun(conn, { repoId: 'r', number: 7 })).rejects.toThrow('not allowed')
})
