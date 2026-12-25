import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { isHidden } from '../src/hidden.js'

test('설치본은 격리해 띄운 때만 시험용으로 본다', () => {
  const on = { PITTER_TEST_HIDDEN: '1' }
  expect(isHidden(on, true)).toBe(false)
  expect(isHidden({ ...on, PITTER_USER_DATA: '' }, true)).toBe(false)
  expect(isHidden({ ...on, PITTER_USER_DATA: '/tmp/x' }, true)).toBe(true)
  expect(isHidden({ PITTER_USER_DATA: '/tmp/x' }, true)).toBe(false)
  expect(isHidden(on, false)).toBe(true)
  expect(isHidden({}, false)).toBe(false)
})

test('설치본에 코드를 넣는 길을 끈 채로 묶는다', () => {
  const yml = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
  expect(yml).toMatch(/^electronFuses:$/m)
  expect(yml).toMatch(/^ {2}enableNodeOptionsEnvironmentVariable: false$/m)
  expect(yml).toMatch(/^ {2}enableNodeCliInspectArguments: false$/m)
})
