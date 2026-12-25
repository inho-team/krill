import { DesignReport, type Measured, type MeasuredNode } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { compare, report } from '../src/index.js'
import { ink, measured, node } from './measured.js'

const GRAY = 'rgb(200, 200, 200)'
const hints = (n: number, o: Partial<MeasuredNode> = {}) =>
  Array.from({ length: n }, (_, i) => ink(GRAY, { selector: `#h${i}`, shape: 'p.hint', text: `글 ${i}`, ...o }))
const phone = (nodes: MeasuredNode[], o: Partial<Measured> = {}) =>
  measured(nodes, { size: { width: 390, height: 844 }, ...o })
const make = (all: Measured[], palette: string[] | null = null) =>
  report(all, { rules: ['contrast', 'overflow', 'clip', 'token'], palette })

test('모양과 값이 같은 요소와 다른 크기의 같은 문제를 한 묶음으로 만든다', () => {
  const r = make([measured(hints(12)), phone(hints(3))])
  expect(r.groups).toHaveLength(1)
  expect(r.groups[0]).toMatchObject({ count: 12, sizes: ['1440x900', '390x844'], text: '글 0' })
  expect(r.groups[0]!.selectors).toHaveLength(12)
  expect(r.conditions).toMatchObject({ url: 'http://localhost:5173/', sizes: ['1440x900', '390x844'] })
  expect(DesignReport.parse(r)).toEqual(r)
})

test('모양이나 색이 다르면 나눈다', () => {
  const r = make([
    measured([...hints(1), ...hints(1, { shape: 'p.other' }), ...hints(1, { color: 'rgb(180, 180, 180)' })]),
  ])
  expect(r.groups).toHaveLength(3)
})

test('색 지적은 요소의 모양이 달라도 색으로 묶는다', () => {
  const paints = { color: 'rgb(1, 2, 3)' }
  const r = make([measured([node({ paints }), node({ selector: '#b', shape: 'h1', paints })])], ['#ffffff'])
  expect(r.groups).toMatchObject([{ rule: 'token', count: 2 }])
})

test('오류, 경고, 참고 순이고 그 안에서는 많은 것부터다', () => {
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

test('판정하지 못한 수는 크기마다 더하지 않고 큰 값을 쓴다', () => {
  const blind = (n: number) => hints(n, { grounds: 'unknown' })
  expect(make([measured(blind(3)), phone(blind(5))]).unknown.contrast).toBe(5)
})

test('고친 것, 남은 것, 새로 생긴 것을 나눈다', () => {
  const before = make([measured([...hints(3), node({ selector: '#cut', shape: 'cut', cut: { x: 20, y: 0 } })])])
  // 대표 요소만 고쳐도 묶음은 남은 것이다.
  const after = make([measured([...hints(3).slice(1), ink(GRAY, { selector: '#new', shape: 'new' })])])
  const r = compare(before, after)
  if ('differs' in r) throw new Error('비교해야 한다')
  expect(r.fixed.map((g) => g.selectors[0])).toEqual(['#cut'])
  expect(r.left.map((g) => [g.selectors[0], g.was, g.count])).toEqual([['#h1', 3, 2]])
  expect(r.added.map((g) => g.selectors[0])).toEqual(['#new'])
})

test('색을 표에 없는 다른 색으로 바꾸면 해결로만 세지 않는다', () => {
  const at = (color: string) => make([measured([node({ paints: { color } })])], ['#ffffff'])
  const r = compare(at('rgb(1, 2, 3)'), at('rgb(4, 5, 6)'))
  if ('differs' in r) throw new Error('비교해야 한다')
  expect([r.fixed.length, r.left.length, r.added.length]).toEqual([1, 0, 1])
})

test('조건이 다르면 비교하지 않고 다른 항목을 알린다', () => {
  const a = make([measured([])], ['#ffffff'])
  expect(compare(a, make([phone([])], ['#ffffff']))).toEqual({ differs: ['sizes'] })
  expect(compare(a, make([measured([], { url: 'http://localhost:5173/b' })]))).toEqual({ differs: ['url', 'palette'] })
  // 적은 순서만 다른 것은 같은 조건이다.
  const two = (palette: string[]) => make([measured([])], palette)
  expect(compare(two(['#000000', '#ffffff']), two(['#ffffff', '#000000']))).not.toHaveProperty('differs')
})
