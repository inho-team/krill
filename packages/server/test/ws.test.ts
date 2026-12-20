import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { startTestServer, TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

function connect(url: string, headers: Record<string, string> = {}) {
  return new Promise<{ ws: WebSocket; status: 'open' } | { status: number }>((resolve) => {
    const ws = new WebSocket(url, { headers })
    ws.once('open', () => resolve({ ws, status: 'open' }))
    ws.once('unexpected-response', (_req, res) => resolve({ status: res.statusCode ?? 0 }))
    ws.once('error', () => resolve({ status: -1 }))
  })
}

const wsUrl = (httpUrl: string, token?: string) =>
  `${httpUrl.replace('http', 'ws')}/api/v1/ws${token ? `?token=${token}` : ''}`

test('세션 토큰 없는 WebSocket은 거절한다', async () => {
  const { server } = await startTestServer()
  close = server.close
  expect(await connect(wsUrl(server.url))).toEqual({ status: 401 })
})

test('다른 출처(Origin)의 WebSocket은 거절한다', async () => {
  const { server } = await startTestServer()
  close = server.close
  expect(await connect(wsUrl(server.url, TOKEN), { origin: 'https://example.com' })).toEqual({ status: 403 })
})

test('모르는 메시지 type에는 error로 답한다', async () => {
  const { server } = await startTestServer()
  close = server.close
  const r = await connect(wsUrl(server.url, TOKEN), { origin: server.url })
  if (r.status !== 'open') throw new Error(`연결 실패 ${r.status}`)
  const reply = new Promise<unknown>((resolve) =>
    r.ws.on('message', (m) => {
      const msg = JSON.parse(String(m)) as { type: string }
      if (msg.type === 'error') resolve(msg)
    }),
  )
  r.ws.send(JSON.stringify({ v: 1, type: 'terminal.explode' }))
  expect(await reply).toMatchObject({ type: 'error', code: 'bad_request' })
  r.ws.close()
})

// 오류를 듣는 곳이 없으면 서버 프로세스에 처리되지 않은 예외가 난다. vitest는 그 예외를 실패로 본다.
test.each(['ws', 'device-ws', 'browser-ws', 'screen-ws'])('너무 큰 메시지는 %s 연결만 끊는다', async (path) => {
  const { server } = await startTestServer()
  close = server.close
  const ws = new WebSocket(`${server.url.replace('http', 'ws')}/api/v1/${path}?token=${TOKEN}`)
  ws.on('error', () => undefined)
  const closed = new Promise<void>((resolve) => ws.once('close', () => resolve()))
  ws.once('open', () => ws.send(Buffer.alloc(2 * 1024 * 1024 + 1)))
  await closed
  const next = await connect(wsUrl(server.url, TOKEN))
  expect(next.status).toBe('open')
  if ('ws' in next) next.ws.close()
})
