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
/** State after moving c to a new group on the right. */
const two = () => splitGroup(start(), ids, 'c', 'main', 'right', 'g2')

test('splitting a tab creates a new group, and the group it left keeps its current tab', () => {
  const g = two()
  expect(g.layout).toEqual({ direction: 'right', ratio: 0.5, first: 'main', second: 'g2' })
  expect(g).toMatchObject({ shown: { main: 'a', g2: 'c' }, focused: 'g2' })
  expect(['a', 'b', 'c'].map((id) => isShown(g, 'c', id))).toEqual([true, false, true])
  // Left and top are placed first.
  expect(groupIds(splitGroup(start(), ids, 'a', 'main', 'top', 'g2'))).toEqual(['g2', 'main'])
  // Moving the current tab shows its neighbour.
  expect(splitGroup(start(), ids, 'a', 'main', 'left', 'g2').shown).toEqual({ main: 'b', g2: 'a' })
})

test('an only tab moves with its group, and nothing changes when the result would be the same', () => {
  const g = two()
  expect(splitGroup(g, ids, 'c', 'g2', 'left', 'x')).toBe(g)
  expect(splitGroup(g, ids, 'c', 'main', 'right', 'x')).toBe(g)
  expect(splitGroup(g, ids, 'c', 'main', 'left', 'x').layout).toMatchObject({ first: 'g2', second: 'main' })
  expect(joinGroup(g, ids, 'c', 'g2')).toBe(g)
  expect(joinGroup(g, ids, 'c', '없음')).toBe(g)
})

test('an empty group collapses and focus goes to a remaining group', () => {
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

test('closing the current tab shows another in the same group, and a new tab opens in the focused group', () => {
  const g = settleGroups(two(), [...ids, 'd'], { ids, active: 'c' }, 'd').groups
  expect(g).toMatchObject({ of: { d: 'g2' }, shown: { main: 'a', g2: 'd' } })
  // The store picks the last tab, but the group picks again within itself.
  const left = settleGroups(g, ['a', 'c', 'd'], { ids: [...ids, 'd'], active: 'b' }, 'd')
  expect(left.active).toBe('a')
  // A new tab chosen while closing is left alone.
  expect(settleGroups(g, ['a', 'b', 'c', 'e'], { ids: [...ids, 'd'], active: 'd' }, 'e').active).toBe('e')
})

test('a group remains for the next tab even when every tab is closed', () => {
  const none = settleGroups(two(), [], { ids, active: 'c' }, undefined).groups
  const next = settleGroups(none, ['z'], { ids: [], active: undefined }, 'z')
  expect(groupIds(next.groups)).toHaveLength(1)
  expect(next.active).toBe('z')
})

test('after a restart, restored tabs go back to their places first', () => {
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

test('dropping splits only within the outer fifth of an edge', () => {
  expect([dropZone(0.1, 0.5), dropZone(0.9, 0.1), dropZone(0.5, 0.1), dropZone(0.5, 0.9), dropZone(0.5, 0.5)]).toEqual([
    'left',
    'right',
    'top',
    'bottom',
    'center',
  ])
})
