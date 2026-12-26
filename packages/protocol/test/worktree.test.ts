import { expect, test } from 'vitest'
import { isWorktreeName, needsForce } from '../src/index.js'

const safe = {
  name: 'fix',
  branch: 'fix',
  changes: 0,
  unpushed: 0,
  localOnly: { count: 0, samples: [], complete: true },
  complete: true,
  sessions: 2,
  terminals: 1,
}

test.each([
  ['nothing to lose', {}, false, false],
  ['commits remain if the branch is kept', { unpushed: 3 }, false, false],
  ['they remain without an upstream too if the branch is kept', { unpushed: null }, false, false],
  ['unpushed commits are lost if the branch is deleted too', { unpushed: 3 }, true, true],
  ['deletes a branch without an upstream', { unpushed: null }, true, true],
  ['deletes a fully pushed branch', {}, true, false],
  ['commits on a detached HEAD may not be on a branch', { branch: null, unpushed: null }, false, true],
  ['uncommitted files', { changes: 1 }, false, true],
  ['the list of changes is not complete', { complete: false }, false, true],
  ['files that exist only in this folder', { localOnly: { count: 1, samples: ['.env'], complete: true } }, false, true],
  [
    'not all files that exist only in this folder were seen',
    { localOnly: { count: 0, samples: [], complete: false } },
    false,
    true,
  ],
  ['files that exist only in this folder could not be read', { localOnly: null }, false, true],
])('%s', (_name, over, deleteBranch, force) => {
  expect(needsForce({ ...safe, ...over }, deleteBranch)).toBe(force)
})

test('names that can be created', () => {
  expect(['fix', 'feat/로그인', 'a b'].map(isWorktreeName)).toEqual([true, true, true])
  expect(['', ' ', '-f', 'a\nb'].map(isWorktreeName)).toEqual([false, false, false, false])
})

test('for merged work, commits do not count even when the branch is deleted too, but files and a detached HEAD still count', () => {
  expect(needsForce({ ...safe, unpushed: null }, true, true)).toBe(false)
  expect(needsForce({ ...safe, unpushed: 2, branch: null }, true, true)).toBe(true)
  expect(needsForce({ ...safe, changes: 1 }, true, true)).toBe(true)
})
