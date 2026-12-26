import { DesignReport, type Measured, type MeasuredNode } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { compare, report } from '../src/index.js'
import { ink, measured, node } from './measured.js'

const GRAY = 'rgb(200, 200, 200)'
const hints = (n: number, o: Partial<MeasuredNode> = {}) =>
  Array.from({ length: n }, (_, i) => ink(GRAY, { selector: `#h${i}`, shape: 'p.hint', text: `text ${i}`, ...o }))
const phone = (nodes: MeasuredNode[], o: Partial<Measured> = {}) =>
  measured(nodes, { size: { width: 390, height: 844 }, ...o })
const make = (all: Measured[], palette: string[] | null = null) =>
  report(all, { rules: ['contrast', 'overflow', 'clip', 'token'], palette })

test('groups elements with the same shape and value, and the same problem at other sizes', () => {
  const r = make([measured(hints(12)), phone(hints(3))])
  expect(r.groups).toHaveLength(1)
  expect(r.groups[0]).toMatchObject({ count: 12, sizes: ['1440x900', '390x844'], text: 'text 0' })
  expect(r.groups[0]!.selectors).toHaveLength(12)
  expect(r.conditions).toMatchObject({ url: 'http://localhost:5173/', sizes: ['1440x900', '390x844'] })
  expect(DesignReport.parse(r)).toEqual(r)
})

test('splits when the shape or color differs', () => {
  const r = make([
    measured([...hints(1), ...hints(1, { shape: 'p.other' }), ...hints(1, { color: 'rgb(180, 180, 180)' })]),
  ])
  expect(r.groups).toHaveLength(3)
})

test('groups color findings by color even if the element shapes differ', () => {
  const paints = { color: 'rgb(1, 2, 3)' }
  const r = make([measured([node({ paints }), node({ selector: '#b', shape: 'h1', paints })])], ['#ffffff'])
  expect(r.groups).toMatchObject([{ rule: 'token', count: 2 }])
})

test('orders by error, warn, note, and by count within each', () => {
  const cut = { x: 20, y: 0 }
  const nodes = [
    node({ selector: '#c', shape: 'c', cut, paints: { color: 'rgb(1, 2, 3)' } }),
    ...hints(1, { shape: 'one' }),
    ...hints(2, { shape: 'two' }),
  ]
  const r = make([measured(nodes)], ['#c8c8c8'])
  expect(r.groups.map((g) => [g.rule, g.count])).toEqual([
    ['contrast', 2],
    ['contrast', 1],
    ['clip', 1],
    ['token', 1],
  ])
})

test('uses the largest count of unjudged items instead of adding up the sizes', () => {
  const blind = (n: number) => hints(n, { grounds: 'unknown' })
  expect(make([measured(blind(3)), phone(blind(5))]).unknown.contrast).toBe(5)
})

test('separates what was fixed, what is left and what is new', () => {
  const before = make([measured([...hints(3), node({ selector: '#cut', shape: 'cut', cut: { x: 20, y: 0 } })])])
  // Even if only the representative element is fixed, the group is still left.
  const after = make([measured([...hints(3).slice(1), ink(GRAY, { selector: '#new', shape: 'new' })])])
  const r = compare(before, after)
  if ('differs' in r) throw new Error('Must be comparable')
  expect(r.fixed.map((g) => g.selectors[0])).toEqual(['#cut'])
  expect(r.left.map((g) => [g.selectors[0], g.was, g.count])).toEqual([['#h1', 3, 2]])
  expect(r.added.map((g) => g.selectors[0])).toEqual(['#new'])
})

test('changing a color to another color outside the table does not count as fixed only', () => {
  const at = (color: string) => make([measured([node({ paints: { color } })])], ['#ffffff'])
  const r = compare(at('rgb(1, 2, 3)'), at('rgb(4, 5, 6)'))
  if ('differs' in r) throw new Error('Must be comparable')
  expect([r.fixed.length, r.left.length, r.added.length]).toEqual([1, 0, 1])
})

test('does not compare when the conditions differ, and reports what differs', () => {
  const a = make([measured([])], ['#ffffff'])
  expect(compare(a, make([phone([])], ['#ffffff']))).toEqual({ differs: ['sizes'] })
  expect(compare(a, make([measured([], { url: 'http://localhost:5173/b' })]))).toEqual({ differs: ['url', 'palette'] })
  // Conditions that differ only in order are the same.
  const two = (palette: string[]) => make([measured([])], palette)
  expect(compare(two(['#000000', '#ffffff']), two(['#ffffff', '#000000']))).not.toHaveProperty('differs')
})
