import { OrcaRpcError } from '@pitter/orca-client'
import { expect, test } from 'vitest'
import { ComputerLinks } from '../src/computer-links.js'
import { rig } from './cli-fixture.js'

/** 기기마다 공개키가 다르고, 조작 코드는 'orca://pair?<기기 번호>'다. */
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

test('이 컴퓨터는 코드 없이 켜고, 끄면 남은 권한까지 없앤다', async () => {
  const t = await make()
  expect(await t.links.status(t.mac)).toEqual({ on: false })
  expect(() => t.links.get(t.mac)).toThrow(/설정/)
  expect(await t.links.enable(t.mac)).toEqual({ on: true })
  expect(t.links.get(t.mac)).toMatchObject({ platform: 'darwin', conn: { hostPublicKeyB64: 'key-0' } })
  // 앱을 다시 켜도 남는다.
  expect(t.open().get(t.mac)).toMatchObject({ platform: 'darwin' })
  expect(await t.links.disable(t.mac)).toEqual({})
  expect(t.off).toEqual([t.mac])
  expect(t.revoked).toHaveLength(1)
  expect(() => t.links.get(t.mac)).toThrow(/설정/)
})

test('다른 기기는 그 기기에서 실행할 명령을 주고, orca가 낸 JSON을 통째로 받아도 된다', async () => {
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

test('다른 기기의 코드와 조작 권한이 없는 코드는 저장하지 않는다', async () => {
  const t = await make()
  expect(await code(t.links.enable(t.mini, 'orca://pair?0'))).toBe('computer_wrong_host')
  t.over.denied = true
  expect(await code(t.links.enable(t.mini, 'orca://pair?1'))).toBe('computer_no_control')
  expect(await code(t.links.enable(t.mac))).toBe('computer_no_control')
  // 이 컴퓨터에 새로 만든 페어링은 남기지 않는다.
  expect(t.revoked).toEqual(['dev-local'])
  expect(t.store.listDocs('computer-link')).toEqual([])
  expect(t.logs.join('\n')).not.toContain('orca://')
})

test('켜져 있는 동안 빠진 권한과 해제된 연결을 알린다', async () => {
  const t = await make({ missing: ['accessibility'] })
  expect(await t.links.enable(t.mac)).toEqual({ on: true, missing: ['accessibility'] })
  t.over.gone = true
  expect(await t.links.status(t.mac)).toMatchObject({ on: true, error: expect.stringContaining('다시 켠다') })
})

test('krill에서 지운 기기의 연결을 없앤다', async () => {
  const t = await make()
  await t.links.enable(t.mini, 'orca://pair?1')
  t.hosts.remove(t.mini)
  expect(t.off).toEqual([t.mini])
  expect(t.store.listDocs('computer-link')).toEqual([])
})

test('이 컴퓨터를 지우거나 다시 연결해도 남은 권한을 없앤다', async () => {
  const t = await make()
  await t.links.enable(t.mac)
  t.hosts.remove(t.mac)
  expect(t.off).toEqual([t.mac])
  expect(t.revoked).toHaveLength(1)
})
