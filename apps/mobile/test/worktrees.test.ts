import { CreateWorktree, needsForce, type RemovalCheck } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { losses, newRequestId, removableHere } from '../src/state/worktrees'

const clean: RemovalCheck = {
  name: 'fix-login',
  branch: 'fix-login',
  changes: 0,
  unpushed: 0,
  localOnly: { count: 0, samples: [], complete: true },
  complete: true,
  sessions: 0,
  terminals: 0,
  token: 't',
}

test('the request marker is in the UUID form the server accepts and differs each time', () => {
  const a = newRequestId()
  const body = { requestId: a, repoId: 'r', name: 'fix-login', baseBranch: 'main' }
  expect(CreateWorktree.safeParse(body).success).toBe(true)
  expect(newRequestId()).not.toBe(a)
  // The form does not break even with the largest random numbers.
  expect(CreateWorktree.safeParse({ ...body, requestId: newRequestId(() => 0.999999) }).success).toBe(true)
  expect(CreateWorktree.safeParse({ ...body, requestId: newRequestId(() => 0) }).success).toBe(true)
})

test('can be deleted from the phone when nothing would be lost', () => {
  expect(losses(clean, false)).toEqual([])
  expect(removableHere(clean, false)).toBe(true)
})

test('counts uncommitted files and files that exist only in this folder', () => {
  const c = { ...clean, changes: 2, localOnly: { count: 1, samples: ['.env'], complete: true } }
  expect(losses(c, false)).toEqual([
    { kind: 'changes', n: 2 },
    { kind: 'localOnly', n: 1 },
  ])
  expect(removableHere(c, false)).toBe(false)
})

test('unpushed commits are lost only when the branch is deleted too', () => {
  const c = { ...clean, unpushed: 3 }
  expect(losses(c, false)).toEqual([])
  expect(losses(c, true)).toEqual([{ kind: 'unpushed', n: 3 }])
  expect(losses({ ...clean, unpushed: null }, true)).toEqual([{ kind: 'noUpstream' }])
  expect(losses({ ...clean, branch: null, unpushed: null }, false)).toEqual([{ kind: 'detached' }])
})

test('says so when something could not be checked', () => {
  expect(losses({ ...clean, localOnly: null }, false)).toEqual([{ kind: 'unknown' }])
  expect(losses({ ...clean, complete: false }, false)).toEqual([{ kind: 'unknown' }])
})

test('if there is nothing to list, the server also deletes without confirmation (same rule as the server)', () => {
  const cases: [RemovalCheck, boolean][] = [
    [clean, false],
    [clean, true],
    [{ ...clean, changes: 1 }, false],
    [{ ...clean, unpushed: 2 }, false],
    [{ ...clean, unpushed: 2 }, true],
    [{ ...clean, unpushed: null }, true],
    [{ ...clean, branch: null, unpushed: 1 }, false],
    [{ ...clean, localOnly: null }, false],
    [{ ...clean, localOnly: { count: 0, samples: [], complete: false } }, false],
  ]
  for (const [c, del] of cases) expect(losses(c, del).length > 0).toBe(needsForce(c, del))
})
