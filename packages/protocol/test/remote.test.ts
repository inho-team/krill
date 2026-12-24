import { expect, test } from 'vitest'
import { ClaimRequest, ClientMessage, RemoteSettingsPatch } from '../src/index.js'

test('parses phone attach and restore', () => {
  const a = ClientMessage.parse({
    v: 1,
    type: 'terminal.attach',
    reqId: 'r',
    hostId: 'h',
    terminalId: 't',
    cols: 40,
    rows: 20,
    phone: true,
  })
  expect(a).toMatchObject({ phone: true })
  expect(ClientMessage.parse({ v: 1, type: 'terminal.restore', hostId: 'h', terminalId: 't' }).type).toBe(
    'terminal.restore',
  )
})

test('rejects bad claim code', () => {
  expect(ClaimRequest.safeParse({ code: 'ABCD2345', name: 'iPhone' }).success).toBe(true)
  expect(ClaimRequest.safeParse({ code: 'abcd2345', name: 'iPhone' }).success).toBe(false)
  expect(ClaimRequest.safeParse({ code: 'ABCD0145', name: 'iPhone' }).success).toBe(false)
  expect(ClaimRequest.safeParse({ code: 'ABCD2345', name: '' }).success).toBe(false)
})

test('remote patch bounds restore minutes', () => {
  expect(RemoteSettingsPatch.safeParse({ restoreMinutes: 5, keepPhoneSize: false }).success).toBe(true)
  expect(RemoteSettingsPatch.safeParse({ restoreMinutes: -1 }).success).toBe(false)
  expect(RemoteSettingsPatch.safeParse({ restoreMinutes: 121 }).success).toBe(false)
  expect(RemoteSettingsPatch.safeParse({ enabled: 'yes' }).success).toBe(false)
})
