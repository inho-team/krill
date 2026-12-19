import { afterEach, expect, test, vi } from 'vitest'
import { createHttpClient } from '../src/api/client.js'

// 소켓을 흉내 내 닫힘 코드에 따른 동작을 본다.
class FakeSocket {
  static all: FakeSocket[] = []
  onopen?: () => void
  onmessage?: (e: { data: string }) => void
  onclose?: (e: { code: number }) => void
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
  }
  send() {}
  close() {}
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  FakeSocket.all = []
})

test('기기 해제(4401)로 닫히면 다시 붙지 않고 onRevoked를 부른다', () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const revoked = vi.fn()
  createHttpClient('https://mac.ts.net:47843', '', { onRevoked: revoked })
  expect(FakeSocket.all).toHaveLength(1)
  FakeSocket.all[0]!.onclose?.({ code: 4401 })
  vi.advanceTimersByTime(10_000)
  expect(FakeSocket.all).toHaveLength(1)
  expect(revoked).toHaveBeenCalledOnce()
})

test('다른 이유로 닫히면 다시 붙는다', () => {
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeSocket)
  const revoked = vi.fn()
  createHttpClient('https://mac.ts.net:47843', '', { onRevoked: revoked })
  FakeSocket.all[0]!.onclose?.({ code: 1006 })
  vi.advanceTimersByTime(1000)
  expect(FakeSocket.all).toHaveLength(2)
  expect(revoked).not.toHaveBeenCalled()
})
