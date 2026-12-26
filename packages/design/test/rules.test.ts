import { DESIGN_RULES, type DesignRule, type Measured, type MeasuredFocus } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { judge } from '../src/index.js'
import { ink, measured, node } from './measured.js'

const run = (m: Measured, rule: DesignRule, palette: string[] | null = null) => judge(m, { rules: [rule], palette })
const found = (m: Measured, rule: DesignRule, palette: string[] | null = null) =>
  run(m, rule, palette).findings.map((f) => `${f.level} ${f.value}`)

test('contrast: reports only what is just below the limit', () => {
  expect(found(measured([ink('rgb(119, 119, 119)')]), 'contrast')).toEqual(['error 4.47:1'])
  expect(found(measured([ink('rgb(118, 118, 118)')]), 'contrast')).toEqual([])
})

test('contrast: large text needs 3:1', () => {
  // #959595 is 2.99:1 and #949494 is 3.03:1.
  const big = (c: string, fontPx: number, weight: number) => found(measured([ink(c, { fontPx, weight })]), 'contrast')
  expect(big('#959595', 24, 400)).toHaveLength(1)
  expect(big('#949494', 24, 400)).toEqual([])
  expect(big('#949494', 23.9, 400)).toHaveLength(1)
  expect(big('#949494', 18.67, 700)).toEqual([])
  expect(big('#949494', 18.67, 600)).toHaveLength(1)
  expect(big('#949494', 18.6, 700)).toHaveLength(1)
})

test('contrast: skips disabled buttons, and counts unknown backgrounds as unjudged', () => {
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

test('contrast: blends a translucent text color with its background', () => {
  expect(found(measured([ink('rgba(0, 0, 0, 0.4)')]), 'contrast')).toHaveLength(1)
  expect(found(measured([ink('rgba(0, 0, 0, 0.8)')]), 'contrast')).toEqual([])
})

test('overflow: allows up to 1px', () => {
  const at = (width: number, wide: string[] = []) => measured([], { document: { width, client: 390, wide } })
  expect(found(at(391), 'overflow')).toEqual([])
  expect(found(at(392), 'overflow')).toEqual(['error 392/390'])
  expect(run(at(412, ['.table', '.row']), 'overflow').findings[0]).toMatchObject({ selector: '.table' })
  expect(run(at(412), 'overflow').findings[0]).toMatchObject({ selector: 'html' })
})

test('clip: reports only cuts of more than 6px', () => {
  const at = (x: number, y: number) => found(measured([node({ cut: { x, y } })]), 'clip')
  expect(at(6, 6)).toEqual([])
  expect(at(7, 0)).toEqual(['warn horizontal 7px'])
  expect(at(0, 9)).toEqual(['warn vertical 9px'])
  expect(found(measured([node()]), 'clip')).toEqual([])
})

const button = (x: number, y: number, w: number, h: number, inline = false) =>
  node({ selector: `#b${x}-${y}`, kind: 'control', rect: { x, y, w, h }, target: { inline } })

test('target: reports small and crowded ones', () => {
  expect(found(measured([button(0, 0, 20, 20), button(20, 0, 20, 20)]), 'target')).toEqual([
    'error 20×20',
    'error 20×20',
  ])
  // With centers 24px apart, the 24px circles only touch.
  expect(found(measured([button(0, 0, 20, 20), button(24, 0, 20, 20)]), 'target')).toEqual([])
  expect(found(measured([button(0, 0, 20, 20), button(23, 0, 20, 20)]), 'target')).toHaveLength(2)
  // If the neighbor is large, check whether the circle reaches its box. The circle ends at 22.
  expect(found(measured([button(0, 0, 20, 20), button(21, 0, 100, 40)]), 'target')).toEqual(['error 20×20'])
  expect(found(measured([button(0, 0, 20, 20), button(22, 0, 100, 40)]), 'target')).toEqual([])
})

test('target: only the visible part of something hidden by scrolling is a neighbor', () => {
  const row = (y: number, seen?: { x: number; y: number; w: number; h: number }) => {
    const n = button(0, y, 200, 32)
    return { ...n, target: { inline: false, ...(seen ? { seen } : {}) } }
  }
  const small = button(10, 100, 20, 20)
  expect(found(measured([small, row(112)]), 'target')).toEqual(['error 20×20'])
  // A row that continues behind the bottom bar: fully hidden, or its visible part is apart.
  expect(found(measured([small, row(112, { x: 0, y: 112, w: 200, h: 0 })]), 'target')).toEqual([])
  expect(found(measured([small, row(70, { x: 0, y: 70, w: 200, h: 25 })]), 'target')).toEqual([])
  // Ones hidden together look crowded once scrolled.
  const off = (x: number) => ({
    ...button(x, 900, 20, 20),
    target: { inline: false, seen: { x, y: 900, w: 20, h: 0 } },
  })
  expect(found(measured([off(0), off(20)]), 'target')).toHaveLength(2)
})

test('target: does not report ones that are large enough, alone, inside a sentence, or disabled', () => {
  expect(found(measured([button(0, 0, 24, 24), button(24, 0, 24, 24)]), 'target')).toEqual([])
  expect(found(measured([button(0, 0, 10, 10)]), 'target')).toEqual([])
  expect(found(measured([button(0, 0, 50, 16, true), button(50, 0, 50, 16, true)]), 'target')).toEqual([])
  expect(found(measured([{ ...button(0, 0, 20, 20), disabled: true }, button(20, 0, 40, 40)]), 'target')).toEqual([])
  // A button inside a clickable row does not count as crowded by that row.
  expect(found(measured([button(0, 0, 300, 40), button(270, 10, 20, 20)]), 'target')).toEqual([])
})

test('focus: reports when the look stays the same', () => {
  const at = (changed: boolean): MeasuredFocus => ({ selector: '#a', shape: 'a', text: 'Home', changed })
  expect(found(measured([], { focus: [at(false), at(true)] }), 'focus')).toHaveLength(1)
})

test('ko-break: warns for headings, buttons and labels, and notes for body text', () => {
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

test('token: reports only colors outside the table, once per element', () => {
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
  // A translucent color is checked by its color before blending.
  expect(found(measured([node({ paints: { color: 'rgba(17, 24, 39, 0.5)' } })]), 'token', ['#111827'])).toEqual([])
  const odd = run(measured([node({ paints: { color: 'oklch(0.7 0.1 200)' } })]), 'token', ['#111827'])
  expect([odd.findings, odd.unknown.token]).toEqual([[], 1])
})

test('does not report marked rules, but counts them', () => {
  const bad = ink('rgb(200, 200, 200)', { ignore: ['contrast'], cut: { x: 20, y: 0 } })
  const r = judge(measured([bad]), { rules: [...DESIGN_RULES], palette: null })
  expect(r.findings.map((f) => f.rule)).toEqual(['clip'])
  expect(r.ignored).toBe(1)
})

test('does not check rules that were not chosen', () => {
  const r = judge(measured([ink('rgb(200, 200, 200)', { grounds: 'unknown' })]), { rules: ['clip'], palette: null })
  expect([r.findings, r.unknown.contrast]).toEqual([[], 0])
})

test('reports what could not be measured as it is', () => {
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
