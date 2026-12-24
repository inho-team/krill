import { EventEmitter } from 'node:events'
import { expect, test } from 'vitest'
import type { WebSocket } from 'ws'
import { Connection } from '../src/connection.js'
import type { SessionManager, SessionSink } from '../src/session-manager.js'

test('밀린 화면이 따라잡지 못하면 데몬을 죽이지 않고 끝으로 알린다', async () => {
  const got: { type: string }[] = []
  const ws = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    bufferedAmount: 0,
    send: (text: string) => got.push(JSON.parse(text) as { type: string }),
  })
  let sink: SessionSink | undefined
  const manager = {
    onChange: () => () => undefined,
    list: () => [{ id: 's1', gap: false }],
    attach: async (_id: string, s: SessionSink) => {
      if (sink) throw new Error('화면을 만들지 못했다')
      sink = s
      return () => undefined
    },
  }
  new Connection(ws as unknown as WebSocket, manager as unknown as SessionManager, undefined)
  ws.emit('message', JSON.stringify({ type: 'attach', id: 's1' }))
  await new Promise((r) => setTimeout(r, 10))
  ws.bufferedAmount = 100 * 1024 * 1024
  sink!.data('밀린 출력')
  ws.bufferedAmount = 0
  await new Promise((r) => setTimeout(r, 300))
  expect(got.map((m) => m.type)).toEqual(['hello', 'gone'])
  ws.emit('close')
})

test.skipIf(process.platform === 'win32')('데몬은 실제 등록된 경로와 인수 배열을 세션 관리자에 넘긴다', async () => {
  const got: { type: string; posixShells?: string[]; ok?: boolean }[] = []
  const ws = Object.assign(new EventEmitter(), {
    OPEN: 1,
    readyState: 1,
    bufferedAmount: 0,
    send: (text: string) => got.push(JSON.parse(text)),
  })
  const calls: unknown[] = []
  const manager = {
    onChange: () => () => undefined,
    list: () => [],
    create: async (opts: unknown) => {
      calls.push(opts)
      return undefined
    },
  }
  new Connection(ws as unknown as WebSocket, manager as unknown as SessionManager, undefined)
  const file = got[0]?.posixShells?.[0]
  expect(file).toBeTruthy()
  const create = { type: 'create', reqId: 'a', cwd: '/tmp', cols: 80, rows: 24 }
  const posix = { file, args: ['--rcfile', '/tmp/my profile'] }
  ws.emit('message', JSON.stringify({ ...create, posix }))
  ws.emit('message', JSON.stringify({ ...create, reqId: 'b', posix: { file: '/tmp/unknown' } }))
  await new Promise((resolve) => setImmediate(resolve))
  expect(calls).toEqual([{ cwd: '/tmp', cols: 80, rows: 24, shell: posix }])
  expect(got).toContainEqual(expect.objectContaining({ reqId: 'b', ok: false }))
  ws.emit('close')
})
