import { existsSync } from 'node:fs'
import { expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
import { hostAddress } from '../src/host/process.js'
import { noTerminals } from '../src/no-terminals.js'
import type { FromDaemon } from '../src/protocol.js'
import { cleanup, hostBinary, testDir, waitFor } from './helpers.js'

test('터미널 없는 데몬은 빈 목록을 주고 새 터미널을 거절한다', async () => {
  const dir = testDir()
  const daemon = await startDaemon({ dir, port: 0, log: () => undefined })
  try {
    const clients = new Clients(dir)
    const { token } = clients.claim(clients.createCode())!
    const ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
    const got: FromDaemon[] = []
    ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as FromDaemon))
    await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
    const hello = await waitFor(() => got.find((m) => m.type === 'hello') ?? Promise.reject(new Error('hello 없음')))
    expect(hello).toMatchObject({ sessions: [], terminals: false })
    expect(hello).not.toHaveProperty('screen')
    ws.send(JSON.stringify({ type: 'create', reqId: 'r1', cwd: '/tmp', cols: 80, rows: 24 }))
    const reply = await waitFor(() => got.find((m) => m.type === 'reply') ?? Promise.reject(new Error('reply 없음')))
    expect(reply).toMatchObject({ ok: false, message: '이 데몬은 터미널을 맡지 않는다' })
    expect(existsSync(hostAddress(dir).tokenPath)).toBe(false) // 호스트를 띄우지 않았다
    ws.terminate()
  } finally {
    await daemon.close()
    await cleanup(dir)
  }
})

test('터미널을 맡는 데몬은 hello에 terminals를 싣지 않는다', async () => {
  const dir = testDir()
  const daemon = await startDaemon({ dir, binary: hostBinary, port: 0, log: () => undefined })
  try {
    const clients = new Clients(dir)
    const { token } = clients.claim(clients.createCode())!
    const ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
    const got: FromDaemon[] = []
    ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as FromDaemon))
    await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
    const hello = await waitFor(() => got.find((m) => m.type === 'hello') ?? Promise.reject(new Error('hello 없음')))
    expect(hello).not.toHaveProperty('terminals')
    expect(hello).not.toHaveProperty('screen')
    ws.terminate()
  } finally {
    await daemon.close()
    await cleanup(dir)
  }
})

test('noTerminals는 목록이 비고 변경 알림을 해제할 수 있다', () => {
  const port = noTerminals()
  expect(port.list()).toEqual([])
  expect(port.onChange(() => undefined)).toBeTypeOf('function')
  expect(() => port.destroy()).not.toThrow()
})
