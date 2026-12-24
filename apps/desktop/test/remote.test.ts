import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  WINDOWS_APP_ID,
  isFileOf,
  isRemoteMode,
  sameOrigin,
  loadRemote,
  normalizeServerUrl,
  saveRemote,
} from '../src/remote.js'

test('Windows나 PITTER_REMOTE=1이면 원격 모드', () => {
  expect(isRemoteMode('win32', {})).toBe(true)
  expect(isRemoteMode('darwin', {})).toBe(false)
  expect(isRemoteMode('darwin', { PITTER_REMOTE: '1' })).toBe(true)
})

test('주소는 https만, 시험용 localhost만 http를 받는다', () => {
  expect(normalizeServerUrl('mac.tail1.ts.net:47843')).toEqual({ url: 'https://mac.tail1.ts.net:47843' })
  expect(normalizeServerUrl(' https://mac.tail1.ts.net:47843/pair?code=x ')).toEqual({
    url: 'https://mac.tail1.ts.net:47843',
  })
  expect(normalizeServerUrl('http://127.0.0.1:47801')).toEqual({ url: 'http://127.0.0.1:47801' })
  expect(normalizeServerUrl('http://localhost:47801')).toEqual({ url: 'http://localhost:47801' })
  expect(normalizeServerUrl('http://mac.tail1.ts.net:47843')).toHaveProperty('error')
  expect(normalizeServerUrl('file:///etc/passwd')).toHaveProperty('error')
  expect(normalizeServerUrl('')).toHaveProperty('error')
  expect(normalizeServerUrl('not a url at all')).toHaveProperty('error')
})

test('저장한 주소를 다시 읽고, 깨진 파일은 없는 것으로 본다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-remote-'))
  const file = join(dir, 'remote.json')
  expect(loadRemote(file)).toBeUndefined()
  saveRemote(file, 'https://mac.tail1.ts.net:47843')
  expect(loadRemote(file)).toBe('https://mac.tail1.ts.net:47843')
  saveRemote(file, undefined)
  expect(loadRemote(file)).toBeUndefined()
})

test('Windows 알림 AUMID는 설치본 바로가기의 appId와 같다', () => {
  const yml = readFileSync(join(import.meta.dirname, '../electron-builder.yml'), 'utf8')
  // Windows 체크아웃은 줄 끝이 CRLF일 수 있다.
  expect(yml.split(/\r?\n/)).toContain(`appId: ${WINDOWS_APP_ID}`)
})

test('출처는 앞부분이 아니라 정확히 같아야 한다', () => {
  expect(sameOrigin('https://mac.ts.net/x', 'https://mac.ts.net')).toBe(true)
  expect(sameOrigin('https://mac.ts.net.evil.com/', 'https://mac.ts.net')).toBe(false)
  expect(sameOrigin('https://mac.ts.net:8443/', 'https://mac.ts.net')).toBe(false)
  expect(sameOrigin('not a url', 'https://mac.ts.net')).toBe(false)
  expect(sameOrigin(undefined, 'https://mac.ts.net')).toBe(false)
})

test('연결 화면 IPC는 앱에 든 그 파일에서 온 것만 받는다', () => {
  const page = 'file:///app/assets/connect.html'
  expect(isFileOf('file:///app/assets/connect.html?error=unreachable', page)).toBe(true)
  expect(isFileOf('file:///tmp/evil.html', page)).toBe(false)
  expect(isFileOf('https://mac.ts.net/', page)).toBe(false)
  expect(isFileOf(undefined, page)).toBe(false)
})

test('등록 코드가 붙은 주소를 넣으면 코드를 남긴다', () => {
  expect(normalizeServerUrl('https://mac.ts.net:47843/pair?code=ABCD2345')).toEqual({
    url: 'https://mac.ts.net:47843',
    pairCode: 'ABCD2345',
  })
})
