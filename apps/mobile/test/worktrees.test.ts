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

test('요청 표는 서버가 받는 UUID 모양이고 매번 다르다', () => {
  const a = newRequestId()
  const body = { requestId: a, repoId: 'r', name: 'fix-login', baseBranch: 'main' }
  expect(CreateWorktree.safeParse(body).success).toBe(true)
  expect(newRequestId()).not.toBe(a)
  // 가장 큰 난수에서도 모양이 깨지지 않는다.
  expect(CreateWorktree.safeParse({ ...body, requestId: newRequestId(() => 0.999999) }).success).toBe(true)
  expect(CreateWorktree.safeParse({ ...body, requestId: newRequestId(() => 0) }).success).toBe(true)
})

test('잃을 것이 없으면 폰에서 지울 수 있다', () => {
  expect(losses(clean, false)).toEqual([])
  expect(removableHere(clean, false)).toBe(true)
})

test('커밋하지 않은 파일과 이 폴더에만 있는 파일을 센다', () => {
  const c = { ...clean, changes: 2, localOnly: { count: 1, samples: ['.env'], complete: true } }
  expect(losses(c, false)).toEqual([
    { kind: 'changes', n: 2 },
    { kind: 'localOnly', n: 1 },
  ])
  expect(removableHere(c, false)).toBe(false)
})

test('푸시하지 않은 커밋은 브랜치도 지울 때만 잃는다', () => {
  const c = { ...clean, unpushed: 3 }
  expect(losses(c, false)).toEqual([])
  expect(losses(c, true)).toEqual([{ kind: 'unpushed', n: 3 }])
  expect(losses({ ...clean, unpushed: null }, true)).toEqual([{ kind: 'noUpstream' }])
  expect(losses({ ...clean, branch: null, unpushed: null }, false)).toEqual([{ kind: 'detached' }])
})

test('확인하지 못한 것이 있으면 그렇게 적는다', () => {
  expect(losses({ ...clean, localOnly: null }, false)).toEqual([{ kind: 'unknown' }])
  expect(losses({ ...clean, complete: false }, false)).toEqual([{ kind: 'unknown' }])
})

test('적을 것이 없으면 서버도 확인 없이 지운다(서버와 같은 기준)', () => {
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
