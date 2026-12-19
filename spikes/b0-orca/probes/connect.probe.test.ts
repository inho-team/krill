import { expect, test } from 'vitest'
import * as z from 'zod'
import { call } from '../src/connect.js'
import { loadHost } from '../src/hosts.js'
import { callLocalSocket } from '../src/local-socket.js'
import { observe, probeHost } from './observe.js'

const hostName = probeHost()
const StatusShape = z
  .object({ runtimeId: z.string(), appVersion: z.string().optional() })
  .passthrough()

test('status.get over paired websocket returns runtimeId and app version', async () => {
  const status = await call(loadHost(hostName), 'status.get', undefined, StatusShape)
  observe(hostName, 'status', status)
  expect(status.runtimeId.length).toBeGreaterThan(0)
  expect(status.appVersion, 'appVersion').toMatch(/^\d+\.\d+\.\d+/)
})

test.runIf(hostName === 'macbook')(
  'local unix socket answers status.get but refuses terminal.subscribe',
  async () => {
    const status = await callLocalSocket('status.get', undefined)
    expect(status.ok).toBe(true)
    let subscribe: unknown
    try {
      subscribe = await callLocalSocket('terminal.subscribe', { terminal: 'krill-b0-none' })
    } catch (error) {
      subscribe = { thrown: String(error) }
    }
    observe(hostName, 'local-socket-subscribe', subscribe)
    expect((subscribe as { ok?: boolean }).ok).not.toBe(true)
    expect(JSON.stringify(subscribe)).toContain('streaming transport')
  }
)
