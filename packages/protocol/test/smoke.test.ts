import { expect, test } from 'vitest'
import { API_VERSION } from '../src/index.js'

test('krill API 버전은 1이다', () => {
  expect(API_VERSION).toBe(1)
})
