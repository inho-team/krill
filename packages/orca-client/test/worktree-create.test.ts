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

test('sends the base branch and request ID, and leaves the setup script to the repository settings', async () => {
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

test('checks only the creation record when called again', async () => {
  await create(true)
  expect(calls[0]!.params).toMatchObject({ clientMutationId: ID, clientMutationReplayOnly: true })
  expect(calls[0]!.params).not.toHaveProperty('setupDecision')
})

test.each([
  [{ setupTrustMismatch: { contentHash: 'h' } }, true],
  [{ warning: 'orca.yaml setup hook skipped for /p; pass --setup run to run it.' }, true],
  [{ warning: 'Could not refresh fix-setup from origin.' }, false],
])('was the setup script skipped %j → %s', async (over, setupSkipped) => {
  reply = made(over)
  expect(await create()).toMatchObject({ setupSkipped })
})

test('reports when it branched from a different base', async () => {
  reply = made({ baseFallback: { requestedRef: 'feat' } })
  expect(await create()).toMatchObject({ baseChanged: true })
})

test('gives the code if there is no record, unknown if the response is lost, and reports an unknown shape as is', async () => {
  reply = () => ({ id: 'x', ok: false, error: { code: 'retry_not_replayable', message: 'none' } })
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

test('sends a model for an empty chat only when one was set', async () => {
  const a = { sessionId: `krill-${ID}`, worktreeId: 'w', agent: 'claude' }
  reply = ok({})
  await createEmptyAgentSession({}, { ...a, model: 'm1' })
  await createEmptyAgentSession({}, a)
  expect(calls[0]!.params).toMatchObject({ options: { model: 'm1' } })
  expect(calls[1]!.params).not.toHaveProperty('options')
})

test('passes an explicit setup choice with the ID of the approved shared script, and preserves it when rechecking', async () => {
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
