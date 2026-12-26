import { expect, test } from 'vitest'
import { checkOrcaVersion } from '../src/version.js'

test('1.4.318 with protocol 3 is a verified version', () => {
  expect(checkOrcaVersion({ appVersion: '1.4.318', runtimeProtocolVersion: 3 })).toEqual({
    verified: true,
    appVersion: '1.4.318',
    protocol: 3,
  })
})

test('1.4.400 is not a verified version', () => {
  expect(checkOrcaVersion({ appVersion: '1.4.400', runtimeProtocolVersion: 3 }).verified).toBe(false)
})

test('with a different protocol it is not verified even if the app version matches', () => {
  expect(checkOrcaVersion({ appVersion: '1.4.318', runtimeProtocolVersion: 4 }).verified).toBe(false)
})
