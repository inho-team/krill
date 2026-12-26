import { expect, test } from 'vitest'
import { flatten, parseColor, toHex } from '../src/color.js'

test('브라우저가 주는 색을 읽는다', () => {
  expect(parseColor('rgb(17, 24, 39)')).toEqual({ r: 17, g: 24, b: 39, a: 1 })
  expect(parseColor('rgba(0, 0, 0, 0.5)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 })
  expect(parseColor('rgb(0 0 0 / 50%)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 })
  expect(parseColor('#FFF')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
  expect(parseColor('#11182780')).toMatchObject({ r: 17, g: 24, b: 39 })
  expect(parseColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 })
  expect(toHex(parseColor('color(srgb 1 0.5 0)')!)).toBe('#ff8000')
  expect(parseColor('color(srgb 1 1 1 / 0.25)')?.a).toBe(0.25)
})

test('모르는 색은 짐작하지 않는다', () => {
  for (const c of ['', 'oklch(0.7 0.1 200)', 'color(display-p3 1 0 0)', 'rgb(1, 2)', '#12345', 'color(srgb none 0 0)'])
    expect([c, parseColor(c)]).toEqual([c, undefined])
})

test('반투명한 색을 아래부터 겹친다', () => {
  expect(flatten(['rgb(255, 255, 255)', 'rgba(0, 0, 0, 0.5)'])).toBe('#808080')
  expect(flatten(['rgb(255, 255, 255)', 'rgba(0, 0, 0, 0.5)', 'rgb(1, 2, 3)'])).toBe('#010203')
  // 맨 아래가 비치면 무엇이 보일지 모른다.
  expect(flatten(['rgba(0, 0, 0, 0.5)'])).toBeUndefined()
  expect(flatten([])).toBeUndefined()
  expect(flatten(['rgb(255, 255, 255)', 'oklch(0.7 0.1 200)'])).toBeUndefined()
})
