import { existsSync } from 'node:fs'
import { expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { startDaemon } from '../src/daemon.js'
import { hostAddress } from '../src/host/process.js'
import { noTerminals } from '../src/no-terminals.js'
import type { FromDaemon } from '../src/protocol.js'
import { cleanup, hostBinary, testDir, waitFor } from './helpers.js'

test('a daemon without terminals gives an empty list and refuses new terminals', async () => {
  const dir = testDir()
  const daemon = await startDaemon({ dir, port: 0, log: () => undefined })
  try {
    const clients = new Clients(dir)
    const { token } = clients.claim(clients.createCode())!
    const ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
    const got: FromDaemon[] = []
    ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as FromDaemon))
    await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
    const hello = await waitFor(() => got.find((m) => m.type === 'hello') ?? Promise.reject(new Error('no hello')))
    expect(hello).toMatchObject({ sessions: [], terminals: false })
    expect(hello).not.toHaveProperty('screen')
    ws.send(JSON.stringify({ type: 'create', reqId: 'r1', cwd: '/tmp', cols: 80, rows: 24 }))
    const reply = await waitFor(() => got.find((m) => m.type === 'reply') ?? Promise.reject(new Error('no reply')))
    expect(reply).toMatchObject({ ok: false, message: 'This daemon does not handle terminals' })
    expect(existsSync(hostAddress(dir).tokenPath)).toBe(false) // no host was started
    ws.terminate()
  } finally {
    await daemon.close()
    await cleanup(dir)
  }
})

test('a daemon that handles terminals does not include terminals in hello', async () => {
  const dir = testDir()
  const daemon = await startDaemon({ dir, binary: hostBinary, port: 0, log: () => undefined })
  try {
    const clients = new Clients(dir)
    const { token } = clients.claim(clients.createCode())!
    const ws = new WebSocket(`ws://127.0.0.1:${daemon.port}/v1/ws`, { headers: { authorization: `Bearer ${token}` } })
    const got: FromDaemon[] = []
    ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as FromDaemon))
    await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
    const hello = await waitFor(() => got.find((m) => m.type === 'hello') ?? Promise.reject(new Error('no hello')))
    expect(hello).not.toHaveProperty('terminals')
    expect(hello).not.toHaveProperty('screen')
    ws.terminate()
  } finally {
    await daemon.close()
    await cleanup(dir)
  }
})

test('noTerminals has an empty list and its change notice can be unsubscribed', () => {
  const port = noTerminals()
  expect(port.list()).toEqual([])
  expect(port.onChange(() => undefined)).toBeTypeOf('function')
  expect(() => port.destroy()).not.toThrow()
})
