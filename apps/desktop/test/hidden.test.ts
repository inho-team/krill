import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { isHidden } from '../src/hidden.js'

test('an installed build counts as a test run only when launched isolated', () => {
  const on = { PITTER_TEST_HIDDEN: '1' }
  expect(isHidden(on, true)).toBe(false)
  expect(isHidden({ ...on, PITTER_USER_DATA: '' }, true)).toBe(false)
  expect(isHidden({ ...on, PITTER_USER_DATA: '/tmp/x' }, true)).toBe(true)
  expect(isHidden({ PITTER_USER_DATA: '/tmp/x' }, true)).toBe(false)
  expect(isHidden(on, false)).toBe(true)
  expect(isHidden({}, false)).toBe(false)
})

test('is packaged with the ways to inject code turned off', () => {
  const yml = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
  expect(yml).toMatch(/^electronFuses:$/m)
  expect(yml).toMatch(/^ {2}enableNodeOptionsEnvironmentVariable: false$/m)
  expect(yml).toMatch(/^ {2}enableNodeCliInspectArguments: false$/m)
})
