import { describe, expect, test } from 'vitest'
import { Connection, ConnectionCreate, ConnectionUpdate, HostKey, HostKeyQuestion } from '../src/index.js'

const base = { name: 'Web server', kind: 'ssh', host: 'web.example.com', user: 'deploy', auth: 'agent' }
const key = { algorithm: 'ssh-ed25519', fingerprint: `SHA256:${'A'.repeat(43)}` }

describe('connection format', () => {
  test('fills in defaults for the port and the production mark', () => {
    expect(ConnectionCreate.parse(base)).toMatchObject({ port: 22, production: false })
  })

  test('rejects unknown kinds and authentication methods', () => {
    expect(ConnectionCreate.safeParse({ ...base, kind: 'telnet' }).success).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, auth: 'none' }).success).toBe(false)
  })

  test('rejects spaces and line breaks in the address and user name', () => {
    for (const host of ['a b', 'a\nb', '', ' a'])
      expect(ConnectionCreate.safeParse({ ...base, host }).success, JSON.stringify(host)).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, user: 'root -oProxyCommand=x' }).success).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, host: '2001:db8::1' }).success).toBe(true)
  })

  test('ports range from 1 to 65535', () => {
    for (const port of [0, 65536, 22.5]) expect(ConnectionCreate.safeParse({ ...base, port }).success).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, port: 2222 }).success).toBe(true)
  })

  test('key authentication needs the path or the contents of a key file', () => {
    expect(ConnectionCreate.safeParse({ ...base, auth: 'key' }).success).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, auth: 'key', keyPath: '~/.ssh/id_ed25519' }).success).toBe(true)
    expect(ConnectionCreate.safeParse({ ...base, auth: 'key', secrets: { privateKey: 'k' } }).success).toBe(true)
  })

  test('a connection given to the screen has no fields for secrets', () => {
    const view = {
      ...base,
      id: 'c1',
      port: 22,
      production: false,
      saved: { password: true, privateKey: false, passphrase: false },
      createdAt: 1,
    }
    expect(Connection.safeParse(view).success).toBe(true)
    for (const extra of [{ password: 'x' }, { secrets: { password: 'x' } }, { privateKey: 'x' }])
      expect(Connection.safeParse({ ...view, ...extra }).success).toBe(false)
  })

  test('null deletes when editing', () => {
    const patch = ConnectionUpdate.parse({ group: null, via: null, secrets: { password: null, passphrase: 'p' } })
    expect(patch).toEqual({ group: null, via: null, secrets: { password: null, passphrase: 'p' } })
    expect(ConnectionUpdate.safeParse({ kind: 'ssh' }).success).toBe(false)
  })

  test('fingerprints accept only the SHA256 form', () => {
    expect(HostKey.safeParse(key).success).toBe(true)
    expect(HostKey.safeParse({ ...key, fingerprint: 'MD5:aa:bb' }).success).toBe(false)
    expect(HostKey.safeParse({ ...key, fingerprint: `SHA256:${'A'.repeat(43)}=` }).success).toBe(false)
  })

  test('asking about a changed key requires the accepted key', () => {
    expect(HostKeyQuestion.safeParse({ kind: 'first', connectionId: 'c1', seen: key }).success).toBe(true)
    expect(HostKeyQuestion.safeParse({ kind: 'changed', connectionId: 'c1', seen: key }).success).toBe(false)
    expect(HostKeyQuestion.safeParse({ kind: 'changed', connectionId: 'c1', seen: key, previous: key }).success).toBe(
      true,
    )
  })
})
