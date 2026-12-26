import { OrcaRpcError } from '@pitter/orca-client'
import { expect, test } from 'vitest'
import { ComputerLinks } from '../src/computer/computer-links.js'
import { rig } from './cli-fixture.js'

/** Each device has a different public key, and the control code is 'orca://pair?<device number>'. */
async function make(over: { denied?: boolean; missing?: 'accessibility'[]; gone?: boolean } = {}) {
  const revoked: string[] = []
  let paired = 0
  const t = await rig([{ name: 'mac', local: true }, { name: 'mini' }], undefined, {
    pairFromCode: async (code) => {
      const host = /(\d)$/.exec(code)![1]!
      const connection = {
        endpoint: `ws://100.64.0.${host}:6768/${host}`,
        hostPublicKeyB64: `key-${host}`,
        pairedDeviceId: `dev-${++paired}`,
      }
      return { connection, status: { runtimeId: 'r', appVersion: '1', runtimeProtocolVersion: 3 } } as never
    },
    localControlPairing: async () => ({ code: 'orca://pair?0', deviceId: 'dev-local' }),
    revokeLocalPairing: async (id) => void revoked.push(id),
    computer: {
      info: async () => {
        if (over.gone) throw new OrcaRpcError('computer.permissionsStatus', 'unauthorized', 'x')
        return { platform: 'darwin', missing: over.missing ?? [], locked: false }
      },
      apps: async () => {
        if (over.denied) throw new OrcaRpcError('computer.listApps', 'forbidden', 'x')
        return []
      },
    } as never,
  })
  const open = () => new ComputerLinks(t.store, t.hosts, t.deps, (l) => t.logs.push(l))
  const links = open()
  const off: string[] = []
  links.on('off', (id: string) => off.push(id))
  return { ...t, over, open, links, revoked, off, mac: t.ids[0]!, mini: t.ids[1]! }
}
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code,
  )

test('this computer turns on without a code, and turning it off removes what is left of the permission', async () => {
  const t = await make()
  expect(await t.links.status(t.mac)).toEqual({ on: false })
  expect(() => t.links.get(t.mac)).toThrow(/settings/)
  expect(await t.links.enable(t.mac)).toEqual({ on: true })
  expect(t.links.get(t.mac)).toMatchObject({ platform: 'darwin', conn: { hostPublicKeyB64: 'key-0' } })
  // It stays after an app restart.
  expect(t.open().get(t.mac)).toMatchObject({ platform: 'darwin' })
  expect(await t.links.disable(t.mac)).toEqual({})
  expect(t.off).toEqual([t.mac])
  expect(t.revoked).toHaveLength(1)
  expect(() => t.links.get(t.mac)).toThrow(/settings/)
})

test('another device gives a command to run on that device, and the whole JSON printed by orca is accepted', async () => {
  const t = await make()
  expect(await t.links.status(t.mini)).toEqual({
    on: false,
    pair: 'orca pair --address 100.64.0.1 --grant-desktop-control --json',
  })
  expect(await code(t.links.enable(t.mini))).toBe('computer_bad_code')
  expect(await code(t.links.enable(t.mini, 'ABCD'))).toBe('computer_bad_code')
  const json = JSON.stringify({ result: { pairingUrl: 'orca://pair?1', deviceId: 'd' } })
  expect(await t.links.enable(t.mini, json)).toEqual({ on: true })
  const { revoke } = await t.links.disable(t.mini)
  expect(revoke).toMatch(/^orca pair revoke dev-\d+$/)
  expect(t.revoked).toEqual([])
})

test('does not save the code of another device or one without control permission', async () => {
  const t = await make()
  expect(await code(t.links.enable(t.mini, 'orca://pair?0'))).toBe('computer_wrong_host')
  t.over.denied = true
  expect(await code(t.links.enable(t.mini, 'orca://pair?1'))).toBe('computer_no_control')
  expect(await code(t.links.enable(t.mac))).toBe('computer_no_control')
  // A pairing newly made on this computer is not left behind.
  expect(t.revoked).toEqual(['dev-local'])
  expect(t.store.computerLinks.list()).toEqual([])
  expect(t.logs.join('\n')).not.toContain('orca://')
})

test('tells about a permission missing or a connection revoked while it is on', async () => {
  const t = await make({ missing: ['accessibility'] })
  expect(await t.links.enable(t.mac)).toEqual({ on: true, missing: ['accessibility'] })
  t.over.gone = true
  expect(await t.links.status(t.mac)).toMatchObject({ on: true, error: expect.stringContaining('off and on again') })
})

test('removes the connection of a device deleted in krill', async () => {
  const t = await make()
  await t.links.enable(t.mini, 'orca://pair?1')
  t.hosts.remove(t.mini)
  expect(t.off).toEqual([t.mini])
  expect(t.store.computerLinks.list()).toEqual([])
})

test('removes the leftover permission also when this computer is deleted or connected again', async () => {
  const t = await make()
  await t.links.enable(t.mac)
  t.hosts.remove(t.mac)
  expect(t.off).toEqual([t.mac])
  expect(t.revoked).toHaveLength(1)
})
