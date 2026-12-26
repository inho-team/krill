import { expect, test } from 'vitest'
import { layoutGraph } from '../src/git/graph.js'

const c = (id: string, parents: string[] = []) => ({ id, parents })

test('linear history stays on lane 0', () => {
  const rows = layoutGraph([c('a', ['b']), c('b', ['c']), c('c')])
  expect(rows.map((r) => r.lane)).toEqual([0, 0, 0])
  expect(rows[0]!.down).toEqual([{ from: 0, to: 0 }])
  expect(rows[2]!.down).toEqual([])
})

test('branch and merge use a second lane and join at the merge', () => {
  // m is a merge (parents a, f), f a side branch, and base the common parent of a and f.
  const rows = layoutGraph([c('m', ['a', 'f']), c('f', ['base']), c('a', ['base']), c('base')])
  expect(rows.map((r) => r.lane)).toEqual([0, 1, 0, 0])
  // Two lines go down from the merge row.
  expect(rows[0]!.down).toEqual([
    { from: 0, to: 0 },
    { from: 0, to: 1 },
  ])
  // Row f: two lanes go down side by side.
  expect(rows[1]!.down).toEqual([
    { from: 0, to: 0 },
    { from: 1, to: 1 },
  ])
  // Row a: the side branch (lane 1) merges into lane 0, which goes to base.
  expect(rows[2]!.down).toEqual([
    { from: 0, to: 0 },
    { from: 1, to: 0 },
  ])
})

test('parent outside the list leaves an open line downward', () => {
  const rows = layoutGraph([c('a', ['z'])])
  expect(rows[0]!.down).toEqual([{ from: 0, to: 0 }])
})

test('lanes past four fold into the last lane', () => {
  const rows = layoutGraph([c('m', ['p1', 'p2', 'p3', 'p4', 'p5']), c('p5'), c('p4'), c('p3'), c('p2'), c('p1')])
  expect(Math.max(...rows.map((r) => r.lane))).toBeLessThanOrEqual(3)
  for (const r of rows) for (const e of r.down) expect(e.to).toBeLessThanOrEqual(3)
})
