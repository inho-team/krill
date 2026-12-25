import { beforeEach, expect, test, vi } from 'vitest'
import type { CallOptions } from '../src/rpc.js'

const calls: { method: string; params: Record<string, unknown>; opts: CallOptions }[] = []
let reply: () => unknown
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrcaRaw: async (_c: unknown, method: string, params: Record<string, unknown>, opts: CallOptions) => {
    calls.push({ method, params, opts })
    return reply()
  },
}))

const { createWorktree } = await import('../src/worktree-create.js')
const { createEmptyAgentSession } = await import('../src/agent-session.js')
const { OrcaRpcError, SendOutcomeUnknown } = await import('../src/errors.js')
const { UnexpectedOrcaResponse } = await import('../src/expect-shape.js')

const ID = '7d0e1c2a-0000-4000-8000-000000000001'
const ok = (result: unknown) => () => ({ id: 'x', ok: true, result })
const worktree = { id: 'r1::/p/fix-login', branch: 'refs/heads/fix-login', path: '/p/fix-login' }
const made = (over: object = {}) => ok({ worktree, ...over })
const create = (replay = false) =>
  createWorktree({}, { repoId: 'r1', name: 'fix-login', baseBranch: 'feat', requestId: ID, replay })

beforeEach(() => {
  calls.length = 0
  reply = made()
})

test('기준 브랜치와 요청 ID를 보내고, 준비 스크립트는 저장소 설정에 맡긴다', async () => {
  expect(await create()).toEqual({
    id: 'r1::/p/fix-login',
    branch: 'fix-login',
    path: '/p/fix-login',
    setupSkipped: false,
    baseChanged: false,
  })
  const params = { repo: 'id:r1', name: 'fix-login', baseBranch: 'feat', clientMutationId: ID }
  expect(calls).toEqual([{ method: 'worktree.create', params, opts: { timeoutMs: 200_000 } }])
})

test('다시 부를 때는 만든 기록만 확인하게 한다', async () => {
  await create(true)
  expect(calls[0]!.params).toMatchObject({ clientMutationId: ID, clientMutationReplayOnly: true })
  expect(calls[0]!.params).not.toHaveProperty('setupDecision')
})

test.each([
  [{ setupTrustMismatch: { contentHash: 'h' } }, true],
  [{ warning: 'orca.yaml setup hook skipped for /p; pass --setup run to run it.' }, true],
  [{ warning: 'Could not refresh fix-setup from origin.' }, false],
])('준비 스크립트를 건너뛰었는가 %j → %s', async (over, setupSkipped) => {
  reply = made(over)
  expect(await create()).toMatchObject({ setupSkipped })
})

test('다른 기준에서 갈라졌으면 알린다', async () => {
  reply = made({ baseFallback: { requestedRef: 'feat' } })
  expect(await create()).toMatchObject({ baseChanged: true })
})

test('기록이 없으면 그 코드로, 응답을 잃으면 모른다고, 모르는 모양이면 그대로 알린다', async () => {
  reply = () => ({ id: 'x', ok: false, error: { code: 'retry_not_replayable', message: '없다' } })
  const e = await create(true).catch((x: unknown) => x)
  expect(e).toBeInstanceOf(OrcaRpcError)
  expect(e).toMatchObject({ code: 'retry_not_replayable' })
  reply = () => {
    throw new Error('ws://secret')
  }
  await expect(create()).rejects.toBeInstanceOf(SendOutcomeUnknown)
  reply = ok({ worktree: { branch: 'x', path: '/p' } })
  await expect(create()).rejects.toBeInstanceOf(UnexpectedOrcaResponse)
})

test('빈 채팅은 모델을 정했을 때만 모델을 보낸다', async () => {
  const a = { sessionId: `krill-${ID}`, worktreeId: 'w', agent: 'claude' }
  reply = ok({})
  await createEmptyAgentSession({}, { ...a, model: 'm1' })
  await createEmptyAgentSession({}, a)
  expect(calls[0]!.params).toMatchObject({ options: { model: 'm1' } })
  expect(calls[1]!.params).not.toHaveProperty('options')
})

test('명시적인 준비 선택은 승인한 공유 스크립트 식별값과 함께 전달하고 재확인에도 보존한다', async () => {
  const a = { repoId: 'r1', name: 'fix-login', baseBranch: 'feat', requestId: ID }
  await createWorktree({}, { ...a, replay: false, setup: 'skip' })
  expect(calls[0]?.params).toMatchObject({ setupDecision: 'skip' })
  for (const replay of [false, true]) {
    await createWorktree(
      {},
      { ...a, replay, setup: { decision: 'run', revision: 'a'.repeat(64), approvedSetupHash: 'b'.repeat(64) } },
    )
    expect(calls.at(-1)?.params).toMatchObject({ setupDecision: 'run', approvedSetupHash: 'b'.repeat(64) })
    expect(calls.at(-1)?.params).not.toHaveProperty('revision')
  }
})
