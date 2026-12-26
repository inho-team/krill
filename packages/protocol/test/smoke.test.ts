import { expect, test } from 'vitest'
import { API_VERSION } from '../src/index.js'

test('the krill API version is 1', () => {
  expect(API_VERSION).toBe(1)
})
