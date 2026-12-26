import { expect, test } from 'vitest'
import { CliDesignCheck } from '../src/index.js'

const base = { sizes: [{ width: 1440, height: 900 }], rules: ['contrast'], palette: null }
const ok = (v: object) => CliDesignCheck.safeParse({ ...base, ...v }).success

test('accepts only one of an address or an open page', () => {
  expect(ok({ url: 'localhost:5173' })).toBe(true)
  expect(ok({ space: 'sp_a-1', page: 'p1' })).toBe(true)
  expect(ok({ url: 'localhost:5173', space: 'sp_a-1', page: 'p1' })).toBe(false)
  expect(ok({ space: 'sp_a-1' })).toBe(false)
  expect(ok({})).toBe(false)
})

test('respects the limits on sizes, rules and colors', () => {
  const at = (v: object) => ok({ url: 'a.example', ...v })
  const size = { width: 390, height: 844 }
  expect(at({ sizes: [size, size, size, size] })).toBe(true)
  expect(at({ sizes: [size, size, size, size, size] })).toBe(false)
  expect(at({ sizes: [] })).toBe(false)
  expect(at({ sizes: [{ width: 279, height: 844 }] })).toBe(false)
  expect(at({ sizes: [{ width: 390, height: 2401 }] })).toBe(false)
  expect(at({ rules: ['taste'] })).toBe(false)
  expect(at({ rules: [] })).toBe(false)
  expect(at({ palette: ['#a1b2c3'] })).toBe(true)
  expect(at({ palette: ['red'] })).toBe(false)
  expect(at({ waitFor: 'text=Save' })).toBe(true)
})
