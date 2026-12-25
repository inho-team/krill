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

test('끝날 때까지 기다리게 하고, 거절을 넘기는 값은 보내지 않는다', async () => {
  expect(await remove()).toEqual({ state: 'removed', branch: 'kept', scriptSkipped: false })
  const params = { worktree: 'id:r1::/p/a', force: false, deleteBranch: false, waitForBackgroundRemoval: true }
  expect(calls).toEqual([{ method: 'worktree.rm', params, opts: { timeoutMs: 180_000 } }])
})

test('아직 지우는 중이면 지웠다고 하지 않는다', async () => {
  reply = ok({ removed: false, removing: true })
  expect(await remove()).toMatchObject({ state: 'removing', branch: 'unknown' })
})

test.each([
  ['deleted', 'deleted'],
  ['not-found', 'deleted'],
  ['preserved', 'kept'],
  ['checked-out', 'kept'],
  [undefined, 'unknown'],
])('브랜치 결과 %s는 %s다', async (branchDeleteOutcome, branch) => {
  reply = ok({ removed: true, branchDeleteOutcome })
  expect(await remove()).toMatchObject({ branch })
})

test('건너뛴 정리 스크립트를 알린다', async () => {
  reply = ok({ removed: true, archiveHookSkipped: { reason: 'skipped' }, warning: 'orca.yaml archive hook skipped' })
  expect(await remove()).toMatchObject({ scriptSkipped: true, warning: 'orca.yaml archive hook skipped' })
})

test('지웠다는 답이 아니면 메서드 이름을 담은 오류다', async () => {
  reply = ok({ removed: false, replacementCheckoutAtPath: true })
  await expect(remove()).rejects.toThrow(UnexpectedOrcaResponse)
  await expect(remove()).rejects.toThrow('worktree.rm')
  reply = ok({ refused: { kind: 'structured-session' }, message: '세션을 닫지 못했다' })
  await expect(remove()).rejects.toThrow(OrcaRpcError)
})

test('보낸 뒤 끊기면 결과를 모른다고 한다', async () => {
  reply = () => {
    throw new Error('closed')
  }
  await expect(remove()).rejects.toThrow(SendOutcomeUnknown)
  reply = () => {
    throw Object.assign(new Error('offline'), { data: { requestSent: false } })
  }
  await expect(remove()).rejects.toThrow('offline')
})

test('사라질 파일의 목록이 빠졌으면 다 확인하지 못한 것이다', async () => {
  reply = ok({ count: 1, samplePaths: ['.env'], paths: ['.env'], complete: true })
  expect(await atRiskFiles({}, 'w')).toEqual({ count: 1, samples: ['.env'], paths: ['.env'], complete: true })
  reply = ok({ count: 9, samplePaths: ['.env'], complete: true })
  expect(await atRiskFiles({}, 'w')).toMatchObject({ complete: false })
})

test('기준 브랜치는 짧은 이름으로 준다', async () => {
  reply = ok({ defaultBaseRef: 'origin/main', remoteCount: 1 })
  expect(await defaultBaseRef({}, 'r1')).toBe('origin/main')
  reply = ok({ defaultBaseRef: null, remoteCount: 0 })
  expect(await defaultBaseRef({}, 'r1')).toBeNull()
  reply = ok({ refs: ['refs/heads/fix/a', 'refs/remotes/origin/fix/a'], truncated: false })
  expect(await searchBaseRefs({}, 'r1', 'fix')).toEqual(['fix/a', 'origin/fix/a'])
})

test('고정과 해제는 지정한 ID와 고정 상태만 전송하고 결과를 검증한다', async () => {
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
