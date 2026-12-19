import { act, renderHook } from '@testing-library/react'
import type { GitStatus } from '@krill/protocol'
import { expect, test } from 'vitest'
import { useGit } from '../src/git/useGit.js'
import { fakeClient, sampleStatus } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('reads status, history and branches for the worktree', async () => {
  const fake = fakeClient()
  const { result } = renderHook(() => useGit(fake.client, { hostId: 'h1', worktreeId: 'wt-1' }, { full: true }))
  await flush()
  expect(result.current.status?.branch).toBe('main')
  expect(result.current.history?.commits).toHaveLength(2)
  expect(result.current.branches).toHaveLength(3)
})

test('late answer for the previous worktree does not overwrite the new one', async () => {
  const fake = fakeClient()
  const waits: ((s: GitStatus) => void)[] = []
  fake.client.git.status = (_h, wt) =>
    wt === 'old'
      ? new Promise((resolve) => waits.push(resolve))
      : Promise.resolve(sampleStatus({ branch: 'new-branch' }))
  const { result, rerender } = renderHook(({ wt }) => useGit(fake.client, { hostId: 'h1', worktreeId: wt }), {
    initialProps: { wt: 'old' },
  })
  rerender({ wt: 'new' })
  await flush()
  expect(result.current.status?.branch).toBe('new-branch')
  act(() => waits[0]!(sampleStatus({ branch: 'old-branch' })))
  await flush()
  expect(result.current.status?.branch).toBe('new-branch')
})

test('action refreshes status and reports failure without clearing it', async () => {
  const fake = fakeClient()
  const errors: unknown[] = []
  const { result } = renderHook(() =>
    useGit(fake.client, { hostId: 'h1', worktreeId: 'wt-1' }, { onError: (e) => errors.push(e) }),
  )
  await flush()
  const before = fake.reads.filter((r) => r.startsWith('status')).length
  await act(() => result.current.act({ op: 'fetch' }))
  expect(fake.gitCalls.map((c) => c.action.op)).toEqual(['fetch'])
  expect(fake.reads.filter((r) => r.startsWith('status')).length).toBeGreaterThan(before)
  fake.git.fail = new Error('Commit or discard 2 changed files')
  const ok = await act(() => result.current.act({ op: 'switch', name: 'x', kind: 'local' }))
  expect(ok).toBe(false)
  expect(errors).toHaveLength(1)
  expect(result.current.status?.branch).toBe('main')
})

test('no worktree means nothing is read', async () => {
  const fake = fakeClient()
  const { result } = renderHook(() => useGit(fake.client, undefined))
  await flush()
  expect(result.current.status).toBeUndefined()
  expect(fake.reads).toEqual([])
})
