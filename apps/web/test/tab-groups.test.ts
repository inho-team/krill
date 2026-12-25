import { expect, test } from 'vitest'
import {
  dropZone,
  groupIds,
  isShown,
  joinGroup,
  oneGroup,
  settleGroups,
  splitGroup,
  type SavedGroups,
} from '../src/chrome/tab-groups.js'

const ids = ['a', 'b', 'c']
const start = (active = 'a') => settleGroups(oneGroup(), ids, { ids: [], active: undefined }, active).groups
/** c를 오른쪽 새 그룹으로 옮긴 상태. */
const two = () => splitGroup(start(), ids, 'c', 'main', 'right', 'g2')

test('탭을 나누면 새 그룹이 생기고 떠난 그룹은 보던 탭을 유지한다', () => {
  const g = two()
  expect(g.layout).toEqual({ direction: 'right', ratio: 0.5, first: 'main', second: 'g2' })
  expect(g).toMatchObject({ shown: { main: 'a', g2: 'c' }, focused: 'g2' })
  expect(['a', 'b', 'c'].map((id) => isShown(g, 'c', id))).toEqual([true, false, true])
  // 왼쪽과 위는 앞에 놓인다.
  expect(groupIds(splitGroup(start(), ids, 'a', 'main', 'top', 'g2'))).toEqual(['g2', 'main'])
  // 보던 탭을 옮기면 옆 탭이 보인다.
  expect(splitGroup(start(), ids, 'a', 'main', 'left', 'g2').shown).toEqual({ main: 'b', g2: 'a' })
})

test('하나뿐인 탭은 그룹째 옮기고, 달라질 것이 없으면 그대로다', () => {
  const g = two()
  expect(splitGroup(g, ids, 'c', 'g2', 'left', 'x')).toBe(g)
  expect(splitGroup(g, ids, 'c', 'main', 'right', 'x')).toBe(g)
  expect(splitGroup(g, ids, 'c', 'main', 'left', 'x').layout).toMatchObject({ first: 'g2', second: 'main' })
  expect(joinGroup(g, ids, 'c', 'g2')).toBe(g)
  expect(joinGroup(g, ids, 'c', '없음')).toBe(g)
})

test('그룹이 비면 접히고 초점은 남은 그룹으로 간다', () => {
  const joined = joinGroup(two(), ids, 'c', 'main')
  const { groups, active } = settleGroups(joined, ids, { ids, active: 'c' }, 'c')
  expect(groups).toEqual({
    layout: 'main',
    of: { a: 'main', b: 'main', c: 'main' },
    shown: { main: 'c' },
    focused: 'main',
  })
  expect(active).toBe('c')
  const closed = settleGroups(two(), ['a', 'b'], { ids, active: 'c' }, 'a')
  expect(closed).toMatchObject({ active: 'a', groups: { layout: 'main', focused: 'main' } })
})

test('보던 탭을 닫으면 같은 그룹의 탭을 보고, 새 탭은 초점이 있는 그룹에 열린다', () => {
  const g = settleGroups(two(), [...ids, 'd'], { ids, active: 'c' }, 'd').groups
  expect(g).toMatchObject({ of: { d: 'g2' }, shown: { main: 'a', g2: 'd' } })
  // 스토어는 마지막 탭을 고르지만 그룹 안에서 다시 고른다.
  const left = settleGroups(g, ['a', 'c', 'd'], { ids: [...ids, 'd'], active: 'b' }, 'd')
  expect(left.active).toBe('a')
  // 닫으면서 새 탭을 고른 것은 바꾸지 않는다.
  expect(settleGroups(g, ['a', 'b', 'c', 'e'], { ids: [...ids, 'd'], active: 'd' }, 'e').active).toBe('e')
})

test('탭이 모두 닫혀도 다음 탭을 받을 그룹이 남는다', () => {
  const none = settleGroups(two(), [], { ids, active: 'c' }, undefined).groups
  const next = settleGroups(none, ['z'], { ids: [], active: undefined }, 'z')
  expect(groupIds(next.groups)).toHaveLength(1)
  expect(next.active).toBe('z')
})

test('다시 켜면 돌아온 탭부터 있던 자리에 놓는다', () => {
  const saved: SavedGroups = {
    layout: { direction: 'down', ratio: 0.3, first: 'main', second: 'g9' },
    groupOf: (id) => ({ a: 'main', b: 'g9', c: 'g9' })[id],
    isShown: (id) => id === 'b',
  }
  const none = { ids: [], active: undefined }
  const first = settleGroups(oneGroup(), ['c'], none, 'c', saved).groups
  expect(first).toMatchObject({ layout: 'g9', focused: 'g9' })
  const all = settleGroups(first, ['a', 'b', 'c'], { ids: ['c'], active: 'c' }, 'a', saved).groups
  expect(all.layout).toEqual(saved.layout)
  expect(all.of).toEqual({ a: 'main', b: 'g9', c: 'g9' })
})

test('놓는 자리는 가장자리 5분의 1에서만 나눈다', () => {
  expect([dropZone(0.1, 0.5), dropZone(0.9, 0.1), dropZone(0.5, 0.1), dropZone(0.5, 0.9), dropZone(0.5, 0.5)]).toEqual([
    'left',
    'right',
    'top',
    'bottom',
    'center',
  ])
})
