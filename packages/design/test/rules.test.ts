import { DESIGN_RULES, type DesignRule, type Measured, type MeasuredFocus } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { judge } from '../src/index.js'
import { ink, measured, node } from './measured.js'

const run = (m: Measured, rule: DesignRule, palette: string[] | null = null) => judge(m, { rules: [rule], palette })
const found = (m: Measured, rule: DesignRule, palette: string[] | null = null) =>
  run(m, rule, palette).findings.map((f) => `${f.level} ${f.value}`)

test('contrast: 기준 바로 아래만 걸린다', () => {
  expect(found(measured([ink('rgb(119, 119, 119)')]), 'contrast')).toEqual(['error 4.47:1'])
  expect(found(measured([ink('rgb(118, 118, 118)')]), 'contrast')).toEqual([])
})

test('contrast: 큰 글자는 3:1이다', () => {
  // #959595는 2.99:1, #949494는 3.03:1이다.
  const big = (c: string, fontPx: number, weight: number) => found(measured([ink(c, { fontPx, weight })]), 'contrast')
  expect(big('#959595', 24, 400)).toHaveLength(1)
  expect(big('#949494', 24, 400)).toEqual([])
  expect(big('#949494', 23.9, 400)).toHaveLength(1)
  expect(big('#949494', 18.67, 700)).toEqual([])
  expect(big('#949494', 18.67, 600)).toHaveLength(1)
  expect(big('#949494', 18.6, 700)).toHaveLength(1)
})

test('contrast: 꺼진 단추는 보지 않고, 모르는 바탕은 판정하지 못했다고 센다', () => {
  const gray = 'rgb(200, 200, 200)'
  const r = run(
    measured([
      ink(gray, { disabled: true }),
      ink(gray, { grounds: 'unknown' }),
      ink('oklch(0.8 0 0)'),
      ink(gray, { grounds: ['rgba(255, 255, 255, 0.5)'] }),
    ]),
    'contrast',
  )
  expect(r.findings).toEqual([])
  expect(r.unknown.contrast).toBe(3)
})

test('contrast: 비치는 글자색은 바탕과 섞어 본다', () => {
  expect(found(measured([ink('rgba(0, 0, 0, 0.4)')]), 'contrast')).toHaveLength(1)
  expect(found(measured([ink('rgba(0, 0, 0, 0.8)')]), 'contrast')).toEqual([])
})

test('overflow: 1px까지는 봐준다', () => {
  const at = (width: number, wide: string[] = []) => measured([], { document: { width, client: 390, wide } })
  expect(found(at(391), 'overflow')).toEqual([])
  expect(found(at(392), 'overflow')).toEqual(['error 392/390'])
  expect(run(at(412, ['.table', '.row']), 'overflow').findings[0]).toMatchObject({ selector: '.table' })
  expect(run(at(412), 'overflow').findings[0]).toMatchObject({ selector: 'html' })
})

test('clip: 6px 넘게 잘려야 걸린다', () => {
  const at = (x: number, y: number) => found(measured([node({ cut: { x, y } })]), 'clip')
  expect(at(6, 6)).toEqual([])
  expect(at(7, 0)).toEqual(['warn 가로 7px'])
  expect(at(0, 9)).toEqual(['warn 세로 9px'])
  expect(found(measured([node()]), 'clip')).toEqual([])
})

const button = (x: number, y: number, w: number, h: number, inline = false) =>
  node({ selector: `#b${x}-${y}`, kind: 'control', rect: { x, y, w, h }, target: { inline } })

test('target: 작고 붙어 있으면 걸린다', () => {
  expect(found(measured([button(0, 0, 20, 20), button(20, 0, 20, 20)]), 'target')).toEqual([
    'error 20×20',
    'error 20×20',
  ])
  // 가운데 사이가 24px면 지름 24px 원이 맞닿기만 한다.
  expect(found(measured([button(0, 0, 20, 20), button(24, 0, 20, 20)]), 'target')).toEqual([])
  expect(found(measured([button(0, 0, 20, 20), button(23, 0, 20, 20)]), 'target')).toHaveLength(2)
  // 이웃이 크면 원이 그 상자에 닿는지 본다. 원의 끝은 22다.
  expect(found(measured([button(0, 0, 20, 20), button(21, 0, 100, 40)]), 'target')).toEqual(['error 20×20'])
  expect(found(measured([button(0, 0, 20, 20), button(22, 0, 100, 40)]), 'target')).toEqual([])
})

test('target: 스크롤에 가려진 것은 보이는 부분만 이웃이다', () => {
  const row = (y: number, seen?: { x: number; y: number; w: number; h: number }) => {
    const n = button(0, y, 200, 32)
    return { ...n, target: { inline: false, ...(seen ? { seen } : {}) } }
  }
  const small = button(10, 100, 20, 20)
  expect(found(measured([small, row(112)]), 'target')).toEqual(['error 20×20'])
  // 하단 막대 뒤로 이어진 줄: 전부 가려졌거나, 보이는 부분이 떨어져 있다.
  expect(found(measured([small, row(112, { x: 0, y: 112, w: 200, h: 0 })]), 'target')).toEqual([])
  expect(found(measured([small, row(70, { x: 0, y: 70, w: 200, h: 25 })]), 'target')).toEqual([])
  // 함께 가려진 것끼리는 스크롤하면 붙어 보인다.
  const off = (x: number) => ({
    ...button(x, 900, 20, 20),
    target: { inline: false, seen: { x, y: 900, w: 20, h: 0 } },
  })
  expect(found(measured([off(0), off(20)]), 'target')).toHaveLength(2)
})

test('target: 충분히 크거나, 홀로 있거나, 문장 속이거나, 꺼졌으면 걸리지 않는다', () => {
  expect(found(measured([button(0, 0, 24, 24), button(24, 0, 24, 24)]), 'target')).toEqual([])
  expect(found(measured([button(0, 0, 10, 10)]), 'target')).toEqual([])
  expect(found(measured([button(0, 0, 50, 16, true), button(50, 0, 50, 16, true)]), 'target')).toEqual([])
  expect(found(measured([{ ...button(0, 0, 20, 20), disabled: true }, button(20, 0, 40, 40)]), 'target')).toEqual([])
  // 누르는 줄 안의 단추는 그 줄과 붙은 것으로 보지 않는다.
  expect(found(measured([button(0, 0, 300, 40), button(270, 10, 20, 20)]), 'target')).toEqual([])
})

test('focus: 겉모습이 그대로면 걸린다', () => {
  const at = (changed: boolean): MeasuredFocus => ({ selector: '#a', shape: 'a', text: '홈', changed })
  expect(found(measured([], { focus: [at(false), at(true)] }), 'focus')).toHaveLength(1)
})

test('ko-break: 제목·단추·이름표는 경고, 본문은 참고다', () => {
  const at = (kind: 'heading' | 'control' | 'label' | 'text') =>
    found(measured([node({ kind, broken: ['저/장'] })]), 'ko-break')
  expect([at('heading'), at('control'), at('label'), at('text')]).toEqual([
    ['warn 저/장'],
    ['warn 저/장'],
    ['warn 저/장'],
    ['note 저/장'],
  ])
  expect(found(measured([node({ broken: [] }), node()]), 'ko-break')).toEqual([])
})

test('token: 표에 없는 색만, 한 요소에서 한 번 알린다', () => {
  const n = node({
    paints: {
      color: 'rgb(107, 114, 128)',
      'border-top-color': 'rgb(107, 114, 128)',
      'background-color': 'rgb(17, 24, 39)',
      'outline-color': 'rgba(9, 9, 9, 0)',
    },
  })
  expect(found(measured([n]), 'token', ['#111827'])).toEqual(['note #6b7280'])
  expect(found(measured([n]), 'token', ['#111827', '#6b7280'])).toEqual([])
  expect(found(measured([n]), 'token', null)).toEqual([])
  // 비치는 색은 섞기 전의 색으로 본다.
  expect(found(measured([node({ paints: { color: 'rgba(17, 24, 39, 0.5)' } })]), 'token', ['#111827'])).toEqual([])
  const odd = run(measured([node({ paints: { color: 'oklch(0.7 0.1 200)' } })]), 'token', ['#111827'])
  expect([odd.findings, odd.unknown.token]).toEqual([[], 1])
})

test('표시한 규칙은 지적하지 않고 센다', () => {
  const bad = ink('rgb(200, 200, 200)', { ignore: ['contrast'], cut: { x: 20, y: 0 } })
  const r = judge(measured([bad]), { rules: [...DESIGN_RULES], palette: null })
  expect(r.findings.map((f) => f.rule)).toEqual(['clip'])
  expect(r.ignored).toBe(1)
})

test('고르지 않은 규칙은 보지 않는다', () => {
  const r = judge(measured([ink('rgb(200, 200, 200)', { grounds: 'unknown' })]), { rules: ['clip'], palette: null })
  expect([r.findings, r.unknown.contrast]).toEqual([[], 0])
})

test('재지 못한 것을 그대로 알린다', () => {
  const m = measured([], { skipped: { frames: 2, canvas: 1, nodes: 30, focus: true } })
  expect(judge(m, { rules: ['focus'], palette: null }).unknown).toEqual({
    contrast: 0,
    token: 0,
    frames: 2,
    canvas: 1,
    nodes: 30,
    focus: true,
  })
  expect(judge(m, { rules: ['clip'], palette: null }).unknown.focus).toBe(false)
})
