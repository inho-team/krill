import { OrcaRpcError } from '@pitter/orca-client'
import type { CreatedReview, CreateReview, GitCommit, GitStatus, PullRequest, ReviewStatus } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import { draftOf, since } from '../src/git/reviews.js'
import { fakeOrca } from './fake-orca.js'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

const base = fakeOrca().deps
const HEAD = 'b'.repeat(40)
const onBranch = (over: Partial<GitStatus> = {}) => ({
  ...base.git,
  status: async (): Promise<GitStatus> => ({
    branch: 'feat/x',
    head: HEAD,
    hasUpstream: true,
    ahead: 0,
    behind: 0,
    changes: [],
    operation: 'unknown',
    ...over,
  }),
})
const PR: PullRequest = {
  number: 7,
  title: 'x',
  url: 'https://github.com/me/app/pull/7',
  state: 'open',
  checks: 'pending',
}

/** A server with only part of reviews changed. Records the create, push and find calls in order. */
async function rig(over: Partial<typeof base.reviews> = {}, status: Partial<GitStatus> = {}, push?: Error) {
  const seen: string[] = []
  const reviews = { ...base.reviews, ...over }
  const t = await startTestServer({
    git: {
      ...onBranch(status),
      act: async (_c, _w, a) => {
        seen.push(a.op)
        if (push) throw push
        return { ok: true }
      },
    },
    reviews: {
      ...reviews,
      create: (...a) => (seen.push('create'), reviews.create(...a)),
      forBranch: (...a) => (seen.push('forBranch'), reviews.forBranch(...a)),
    },
  })
  close = t.server.close
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const r = await fetch(`${t.server.url}/api/v1${path}`, {
      method,
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json()) as T }
  }
  const { id } = (await call<{ id: string }>('POST', '/hosts', { name: 'mac', pairingCode: 'orca://pair?x' })).body
  return {
    seen,
    status: () => call<ReviewStatus>('GET', `/hosts/${id}/review?worktree=wt-1`),
    create: (o: Partial<CreateReview> = {}) =>
      call<CreatedReview>('POST', `/hosts/${id}/review`, {
        worktree: 'wt-1',
        branch: 'feat/x',
        repo: { owner: 'me', repo: 'app' },
        base: 'main',
        title: 'Title',
        body: '',
        draft: false,
        push: false,
        ...o,
      }),
    call,
    id,
  }
}

test('gives the repository and the base branch when a PR can be created, and does not look again for a PR known not to exist', async () => {
  const t = await rig()
  expect((await t.status()).body).toEqual({
    repo: { owner: 'me', repo: 'app' },
    branch: 'feat/x',
    base: 'main',
    block: null,
    pr: null,
    lookup: 'not_found',
  })
  expect(t.seen).toEqual([])
})

test('reads the PR when there is one, and says so for a device that is not logged in', async () => {
  const eligibility = async () => ({
    provider: 'github',
    block: 'existing_review' as const,
    review: { number: 7, url: PR.url },
    lookup: 'found' as const,
    base: 'origin/main',
  })
  const t = await rig({ eligibility, forBranch: async () => PR })
  expect((await t.status()).body).toMatchObject({ pr: PR, lookup: 'found' })
  await close!()
  const failed = new OrcaRpcError('hostedReview.forBranch', 'runtime_error', 'GitHub PR lookup failed (auth): no')
  const no = await rig({
    eligibility: async () => ({
      ...(await eligibility()),
      block: 'dirty' as const,
      review: null,
      lookup: 'unavailable' as const,
    }),
    forBranch: () => Promise.reject(failed),
  })
  expect((await no.status()).body).toMatchObject({ pr: null, block: 'auth_required', message: failed.message })
})

test('gives the reason when there is no branch or it is not a GitHub repository', async () => {
  const t = await rig({}, { branch: null })
  expect((await t.status()).body.block).toBe('detached_head')
  await close!()
  const other = await rig({ repo: async () => null })
  expect((await other.status()).body.block).toBe('unsupported_provider')
})

test('neither pushes nor creates when the branch or repository shown in the confirmation has changed', async () => {
  const t = await rig()
  for (const o of [{ branch: 'feat/old' }, { repo: { owner: 'you', repo: 'app' } }])
    expect((await t.create({ ...o, push: true })).body).toMatchObject({ state: 'failed', reason: 'changed' })
  expect(t.seen).toEqual([])
})

test('creates after pushing, and does not create when the push fails', async () => {
  const t = await rig()
  expect((await t.create({ push: true })).body).toMatchObject({ state: 'created', number: 7 })
  expect(t.seen).toEqual(['push', 'create'])
  await close!()
  const no = await rig({}, {}, new OrcaRpcError('git.push', 'runtime_error', 'rejected'))
  expect((await no.create({ push: true })).body).toEqual({
    state: 'failed',
    reason: 'push_failed',
    message: 'git.push: runtime_error: rejected',
  })
  expect(no.seen).toEqual(['push'])
})

test('when it is unknown whether it was created, looks for the PR of the branch instead of creating again', async () => {
  for (const create of [
    async () => ({ state: 'unknown' }) as const,
    () => Promise.reject(new OrcaRpcError('hostedReview.create', 'timeout', 'timed out')),
  ]) {
    const t = await rig({ create, forBranch: async () => PR })
    expect((await t.create()).body).toEqual({ state: 'created', number: 7, url: PR.url })
    expect(t.seen).toEqual(['create', 'forBranch'])
    await close!()
    const none = await rig({ create })
    expect((await none.create()).body).toEqual({ state: 'unknown' })
    expect(none.seen).toEqual(['create', 'forBranch'])
    await close!()
    // An old closed PR is not the one just created.
    const old = await rig({ create, forBranch: async () => ({ ...PR, state: 'closed' }) })
    expect((await old.create()).body).toEqual({ state: 'unknown' })
    await close!()
  }
  close = undefined
})

test('refuses an empty title or an unknown worktree', async () => {
  const t = await rig()
  expect((await t.create({ title: ' ' })).status).toBe(400)
  expect((await t.create({ worktree: 'none' })).status).toBe(400)
  expect(t.seen).toEqual([])
})

const commit = (id: string, parents: string[], message = id): GitCommit => ({
  id,
  shortId: id,
  parents,
  subject: message.split('\n')[0]!,
  message,
  time: 0,
  refs: [],
})

test('leaves out commits of another merged branch and picks only commits after the split', () => {
  const list = [commit('d', ['c', 'm']), commit('m', ['x']), commit('c', ['b']), commit('b', ['a']), commit('a', [])]
  expect(since(list, 'd', 'a').map((c) => c.id)).toEqual(['d', 'c', 'b'])
  expect(since(list, 'a', 'a')).toEqual([])
})

test('with one commit its text becomes the PR text, with several their subjects are collected', () => {
  const one = commit('a', [], 'feat: one\n\nReason\n\nCo-Authored-By: x <x@y>')
  expect(draftOf([one])).toEqual({ title: 'feat: one', body: 'Reason', commits: 1 })
  expect(draftOf([commit('b', [], 'fix: two'), one])).toEqual({
    title: 'feat: one',
    body: '- feat: one\n- fix: two',
    commits: 2,
  })
})
