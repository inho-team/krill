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
  ['잃을 것이 없다', {}, false, false],
  ['브랜치를 남기면 커밋은 남는다', { unpushed: 3 }, false, false],
  ['업스트림이 없어도 브랜치를 남기면 남는다', { unpushed: null }, false, false],
  ['브랜치도 지우면 푸시하지 않은 커밋을 잃는다', { unpushed: 3 }, true, true],
  ['업스트림이 없는 브랜치를 지운다', { unpushed: null }, true, true],
  ['모두 푸시한 브랜치를 지운다', {}, true, false],
  ['분리된 HEAD의 커밋은 브랜치에 없을 수 있다', { branch: null, unpushed: null }, false, true],
  ['커밋하지 않은 파일', { changes: 1 }, false, true],
  ['변경 목록이 전부가 아니다', { complete: false }, false, true],
  ['이 폴더에만 있는 파일', { localOnly: { count: 1, samples: ['.env'], complete: true } }, false, true],
  ['이 폴더에만 있는 파일을 다 보지 못했다', { localOnly: { count: 0, samples: [], complete: false } }, false, true],
  ['이 폴더에만 있는 파일을 읽지 못했다', { localOnly: null }, false, true],
])('%s', (_name, over, deleteBranch, force) => {
  expect(needsForce({ ...safe, ...over }, deleteBranch)).toBe(force)
})

test('만들 수 있는 이름', () => {
  expect(['fix', 'feat/로그인', 'a b'].map(isWorktreeName)).toEqual([true, true, true])
  expect(['', ' ', '-f', 'a\nb'].map(isWorktreeName)).toEqual([false, false, false, false])
})

test('병합된 작업은 브랜치도 지울 때 커밋을 세지 않지만, 파일과 분리된 HEAD는 그대로 센다', () => {
  expect(needsForce({ ...safe, unpushed: null }, true, true)).toBe(false)
  expect(needsForce({ ...safe, unpushed: 2, branch: null }, true, true)).toBe(true)
  expect(needsForce({ ...safe, changes: 1 }, true, true)).toBe(true)
})
