import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { loadHost, saveHost, type B0Host } from '../src/hosts.js'

const host: B0Host = {
  name: 'mac',
  connection: {
    endpoint: 'ws://127.0.0.1:6768',
    hostPublicKeyB64: 'AAAA',
    credential: { kind: 'token', deviceToken: 'secret' }
  },
  pairedAt: '2026-12-19T00:00:00.000Z',
  pairingKind: 'access-link'
}

test('saveHost writes hosts.json with mode 0600 and loadHost round-trips', () => {
  const home = mkdtempSync(join(tmpdir(), 'krill-b0-'))
  saveHost(host, home)
  expect(statSync(join(home, 'hosts.json')).mode & 0o777).toBe(0o600)
  expect(statSync(home).mode & 0o777).toBe(0o700)
  expect(loadHost('mac', home)).toEqual(host)
})

test('saveHost keeps other hosts', () => {
  const home = mkdtempSync(join(tmpdir(), 'krill-b0-'))
  saveHost(host, home)
  saveHost({ ...host, name: 'mac-mini' }, home)
  expect(loadHost('mac', home).name).toBe('mac')
  expect(loadHost('mac-mini', home).name).toBe('mac-mini')
})

test('loadHost throws naming the host when missing', () => {
  const home = mkdtempSync(join(tmpdir(), 'krill-b0-'))
  expect(() => loadHost('mac-mini', home)).toThrow(/mac-mini/)
})
