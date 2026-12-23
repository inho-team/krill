import { expect, test } from 'vitest'
import { checkOrcaVersion } from '../src/version.js'

test('1.4.318 프로토콜 3은 검증된 버전이다', () => {
  expect(checkOrcaVersion({ appVersion: '1.4.318', runtimeProtocolVersion: 3 })).toEqual({
    verified: true,
    appVersion: '1.4.318',
    protocol: 3,
  })
})

test('1.4.400은 검증하지 않은 버전이다', () => {
  expect(checkOrcaVersion({ appVersion: '1.4.400', runtimeProtocolVersion: 3 }).verified).toBe(false)
})

test('프로토콜이 다르면 앱 버전이 같아도 검증하지 않은 버전이다', () => {
  expect(checkOrcaVersion({ appVersion: '1.4.318', runtimeProtocolVersion: 4 }).verified).toBe(false)
})
