import { EventEmitter } from 'node:events'
import { expect, test } from 'vitest'
import type { WebSocket } from 'ws'
import { Connection } from '../src/connection.js'
import { DaemonError } from '../src/errors.js'
import { noTerminals, type TerminalPort } from '../src/no-terminals.js'
import type { SessionManager, SessionSink } from '../src/session-manager.js'

test('if a lagging screen cannot catch up, reports the end without killing the daemon', async () => {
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
      if (sink) throw new Error('Could not create the screen')
      sink = s
      return () => undefined
    },
  }
  new Connection(ws as unknown as WebSocket, manager as unknown as SessionManager, undefined)
  ws.emit('message', JSON.stringify({ type: 'attach', id: 's1' }))
  await new Promise((r) => setTimeout(r, 10))
  ws.bufferedAmount = 100 * 1024 * 1024
  sink!.data('lagging output')
  ws.bufferedAmount = 0
  await new Promise((r) => setTimeout(r, 300))
  expect(got.map((m) => m.type)).toEqual(['hello', 'gone'])
  ws.emit('close')
})

test.skipIf(process.platform === 'win32')(
  'the daemon passes the actual registered path and argument array to the session manager',
  async () => {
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
    expect(got).toContainEqual(expect.objectContaining({ reqId: 'b', ok: false, failure: 'shell_unavailable' }))
    ws.emit('close')
  },
)

test('a refused request carries the reason next to the original message', async () => {
  const ask = async (manager: TerminalPort, request: object) => {
    const got: { type: string }[] = []
    const ws = Object.assign(new EventEmitter(), {
      OPEN: 1,
      readyState: 1,
      bufferedAmount: 0,
      send: (text: string) => got.push(JSON.parse(text) as { type: string }),
    })
    new Connection(ws as unknown as WebSocket, manager, { file: '/bin/sh', args: [] })
    ws.emit('message', JSON.stringify({ reqId: 'r', ...request }))
    await new Promise((resolve) => setImmediate(resolve))
    ws.emit('close')
    return got.find((m) => m.type === 'reply')
  }
  const failing = (e: Error): TerminalPort => ({ ...noTerminals(), close: async () => Promise.reject(e) })
  const close = { type: 'close', id: 's1' }
  expect(await ask(noTerminals(), close)).toMatchObject({ ok: false, failure: 'terminals_off' })
  expect(await ask(noTerminals(), { type: 'later' })).toMatchObject({ failure: 'unsupported' })
  expect(await ask(failing(new DaemonError('terminal_gone', 'No such session: s1')), close)).toMatchObject({
    failure: 'terminal_gone',
    message: 'No such session: s1',
  })
  expect(await ask(failing(new Error('disk')), close)).toMatchObject({ failure: 'failed', message: 'disk' })
})
