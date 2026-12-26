import { expect, test } from 'vitest'
import { flatten, parseColor, toHex } from '../src/color.js'

test('reads the colors that browsers give', () => {
  expect(parseColor('rgb(17, 24, 39)')).toEqual({ r: 17, g: 24, b: 39, a: 1 })
  expect(parseColor('rgba(0, 0, 0, 0.5)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 })
  expect(parseColor('rgb(0 0 0 / 50%)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 })
  expect(parseColor('#FFF')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
  expect(parseColor('#11182780')).toMatchObject({ r: 17, g: 24, b: 39 })
  expect(parseColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 })
  expect(toHex(parseColor('color(srgb 1 0.5 0)')!)).toBe('#ff8000')
  expect(parseColor('color(srgb 1 1 1 / 0.25)')?.a).toBe(0.25)
})

test('does not guess unknown colors', () => {
  for (const c of ['', 'oklch(0.7 0.1 200)', 'color(display-p3 1 0 0)', 'rgb(1, 2)', '#12345', 'color(srgb none 0 0)'])
    expect([c, parseColor(c)]).toEqual([c, undefined])
})

test('stacks translucent colors from the bottom', () => {
  expect(flatten(['rgb(255, 255, 255)', 'rgba(0, 0, 0, 0.5)'])).toBe('#808080')
  expect(flatten(['rgb(255, 255, 255)', 'rgba(0, 0, 0, 0.5)', 'rgb(1, 2, 3)'])).toBe('#010203')
  // If the bottom is translucent, what shows through is unknown.
  expect(flatten(['rgba(0, 0, 0, 0.5)'])).toBeUndefined()
  expect(flatten([])).toBeUndefined()
  expect(flatten(['rgb(255, 255, 255)', 'oklch(0.7 0.1 200)'])).toBeUndefined()
})
