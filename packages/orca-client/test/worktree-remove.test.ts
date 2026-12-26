import { beforeEach, expect, test, vi } from 'vitest'
import type { CallOptions } from '../src/rpc.js'

const calls: { method: string; params: Record<string, unknown>; opts?: CallOptions }[] = []
let reply: () => unknown
const take = async (_c: unknown, method: string, params: Record<string, unknown>, opts?: CallOptions) => {
  calls.push({ method, params, ...(opts ? { opts } : {}) })
  return reply()
}
vi.mock('../src/rpc.js', async (orig) => {
  const real = await orig<typeof import('../src/rpc.js')>()
  return {
    ...real,
    callOrcaRaw: take,
    callOrca: async (
      c: unknown,
      method: string,
      params: Record<string, unknown>,
      shape: { parse(v: unknown): unknown },
    ) => shape.parse(real.resultOf(method, (await take(c, method, params)) as never)),
  }
})

const { atRiskFiles, removeWorktree } = await import('../src/worktree-remove.js')
const { defaultBaseRef, searchBaseRefs } = await import('../src/repo-refs.js')
const { OrcaRpcError, SendOutcomeUnknown } = await import('../src/errors.js')
const { UnexpectedOrcaResponse } = await import('../src/expect-shape.js')

const ok = (result: unknown) => () => ({ id: 'x', ok: true, result })
const remove = () => removeWorktree({}, { worktreeId: 'r1::/p/a', deleteBranch: false, force: false })

beforeEach(() => {
  calls.length = 0
  reply = ok({ removed: true, branchDeleteOutcome: 'skipped' })
})

test('waits until it ends, and does not send the value that skips a refusal', async () => {
  expect(await remove()).toEqual({ state: 'removed', branch: 'kept', scriptSkipped: false })
  const params = { worktree: 'id:r1::/p/a', force: false, deleteBranch: false, waitForBackgroundRemoval: true }
  expect(calls).toEqual([{ method: 'worktree.rm', params, opts: { timeoutMs: 180_000 } }])
})

test('does not say it was deleted while still deleting', async () => {
  reply = ok({ removed: false, removing: true })
  expect(await remove()).toMatchObject({ state: 'removing', branch: 'unknown' })
})

test.each([
  ['deleted', 'deleted'],
  ['not-found', 'deleted'],
  ['preserved', 'kept'],
  ['checked-out', 'kept'],
  [undefined, 'unknown'],
])('branch result %s is %s', async (branchDeleteOutcome, branch) => {
  reply = ok({ removed: true, branchDeleteOutcome })
  expect(await remove()).toMatchObject({ branch })
})

test('reports a skipped cleanup script', async () => {
  reply = ok({ removed: true, archiveHookSkipped: { reason: 'skipped' }, warning: 'orca.yaml archive hook skipped' })
  expect(await remove()).toMatchObject({ scriptSkipped: true, warning: 'orca.yaml archive hook skipped' })
})

test('an answer that does not say deleted is an error that carries the method name', async () => {
  reply = ok({ removed: false, replacementCheckoutAtPath: true })
  await expect(remove()).rejects.toThrow(UnexpectedOrcaResponse)
  await expect(remove()).rejects.toThrow('worktree.rm')
  reply = ok({ refused: { kind: 'structured-session' }, message: 'could not close the session' })
  await expect(remove()).rejects.toThrow(OrcaRpcError)
})

test('says the result is unknown if disconnected after sending', async () => {
  reply = () => {
    throw new Error('closed')
  }
  await expect(remove()).rejects.toThrow(SendOutcomeUnknown)
  reply = () => {
    throw Object.assign(new Error('offline'), { data: { requestSent: false } })
  }
  await expect(remove()).rejects.toThrow('offline')
})

test('if the list of files that would be lost is missing, not everything was checked', async () => {
  reply = ok({ count: 1, samplePaths: ['.env'], paths: ['.env'], complete: true })
  expect(await atRiskFiles({}, 'w')).toEqual({ count: 1, samples: ['.env'], paths: ['.env'], complete: true })
  reply = ok({ count: 9, samplePaths: ['.env'], complete: true })
  expect(await atRiskFiles({}, 'w')).toMatchObject({ complete: false })
})

test('gives the base branch by its short name', async () => {
  reply = ok({ defaultBaseRef: 'origin/main', remoteCount: 1 })
  expect(await defaultBaseRef({}, 'r1')).toBe('origin/main')
  reply = ok({ defaultBaseRef: null, remoteCount: 0 })
  expect(await defaultBaseRef({}, 'r1')).toBeNull()
  reply = ok({ refs: ['refs/heads/fix/a', 'refs/remotes/origin/fix/a'], truncated: false })
  expect(await searchBaseRefs({}, 'r1', 'fix')).toEqual(['fix/a', 'origin/fix/a'])
})

test('pin and unpin send only the given ID and pin state, and verify the result', async () => {
  const { pinWorktree } = await import('../src/worktree-pin.js')
  const id = 'repo::/a'
  for (const isPinned of [true, false]) {
    reply = ok({ worktree: { id, isPinned } })
    await pinWorktree({}, id, isPinned)
    expect(calls.at(-1)).toEqual({ method: 'worktree.set', params: { worktree: 'id:' + id, isPinned } })
  }
  reply = ok({ worktree: { id: 'other', isPinned: true } })
  await expect(pinWorktree({}, id, true)).rejects.toThrow()
  reply = ok({ worktree: { id, isPinned: false } })
  await expect(pinWorktree({}, id, true)).rejects.toThrow()
})
