import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { ConnectionCreate, Connection, type HostKey } from '@pitter/protocol'
import { ConnectionRefused, ConnectionsStore } from '../src/connections/connections-store.js'
import type { SecretBox } from '../src/shared/secret-box.js'
import { openStore } from '../src/storage/store.js'

/** Used in place of the keychain. Reverses and hex-encodes the text so that no plain text remains. */
const box: SecretBox = {
  seal: async (text) => Buffer.from(Buffer.from([...text].reverse().join('')).toString('hex')),
  open: async (data) => [...Buffer.from(data.toString(), 'hex').toString()].reverse().join(''),
}

/** If b is null, it is a run without a keychain. */
function open(dir = mkdtempSync(join(tmpdir(), 'pitter-connections-')), b: SecretBox | null = box) {
  const store = openStore(dir)
  let n = 0
  return {
    dir,
    store,
    connections: new ConnectionsStore(
      store,
      b ?? undefined,
      () => 1000 + n,
      () => `c${++n}`,
    ),
  }
}

const input = (over: Record<string, unknown> = {}) =>
  ConnectionCreate.parse({ name: 'Web', kind: 'ssh', host: 'web.example.com', user: 'deploy', auth: 'agent', ...over })
const key = (letter: string): HostKey => ({ algorithm: 'ssh-ed25519', fingerprint: `SHA256:${letter.repeat(43)}` })

const code = async (run: () => unknown) => {
  try {
    await run()
  } catch (e) {
    if (e instanceof ConnectionRefused) return e.code
    throw e
  }
  return 'ok'
}

describe('connection list', () => {
  test('creates, reopens and reads', async () => {
    const a = open()
    const made = await a.connections.create(input({ group: 'Production', production: true }))
    expect(Connection.safeParse(made).success).toBe(true)
    a.store.close()
    const b = open(a.dir)
    expect(b.connections.list()).toEqual([made])
    expect(b.connections.get(made.id)).toMatchObject({ name: 'Web', port: 22, group: 'Production', production: true })
  })

  test('when editing, keeps missing fields and clears null ones', async () => {
    const { connections } = open()
    const c = await connections.create(input({ group: 'Production', color: '#ff0000' }))
    const next = await connections.update(c.id, { name: 'Web 2', group: null })
    expect(next).toMatchObject({ name: 'Web 2', color: '#ff0000', host: 'web.example.com' })
    expect(next.group).toBeUndefined()
  })

  test('a missing connection is not_found', async () => {
    const { connections } = open()
    expect(await code(() => connections.get('x'))).toBe('not_found')
    expect(await code(() => connections.update('x', { name: 'a' }))).toBe('not_found')
    expect(await code(() => connections.remove('x'))).toBe('not_found')
  })

  test('tells about a change', async () => {
    const { connections } = open()
    const changed = vi.fn()
    connections.on('changed', changed)
    const c = await connections.create(input())
    await connections.update(c.id, { name: 'b' })
    connections.remove(c.id)
    expect(changed).toHaveBeenCalledTimes(3)
  })

  test('changing to key authentication needs a key', async () => {
    const { connections } = open()
    const c = await connections.create(input())
    expect(await code(() => connections.update(c.id, { auth: 'key' }))).toBe('bad_input')
    expect(connections.get(c.id).auth).toBe('agent')
    await connections.update(c.id, { auth: 'key', keyPath: '~/.ssh/id_ed25519' })
    expect(await code(() => connections.update(c.id, { keyPath: null }))).toBe('bad_input')
    await connections.update(c.id, { keyPath: null, secrets: { privateKey: 'KEY-BODY' } })
    expect(await code(() => connections.update(c.id, { secrets: { privateKey: null } }))).toBe('bad_input')
  })
})

describe('connections used as a jump', () => {
  test('does not accept a missing connection, itself or a path that loops back', async () => {
    const { connections } = open()
    const a = await connections.create(input({ name: 'a' }))
    const b = await connections.create(input({ name: 'b', via: a.id }))
    expect(await code(() => connections.create(input({ via: 'nope' })))).toBe('bad_input')
    expect(await code(() => connections.update(a.id, { via: a.id }))).toBe('bad_input')
    expect(await code(() => connections.update(a.id, { via: b.id }))).toBe('bad_input')
    expect(connections.get(a.id).via).toBeUndefined()
  })

  test('a connection that others jump through cannot be deleted', async () => {
    const { connections } = open()
    const a = await connections.create(input({ name: 'a' }))
    const b = await connections.create(input({ name: 'b', via: a.id }))
    expect(await code(() => connections.remove(a.id))).toBe('in_use')
    await connections.update(b.id, { via: null })
    connections.remove(a.id)
    expect(connections.list().map((c) => c.name)).toEqual(['b'])
  })
})

describe('secret values', () => {
  const secrets = { password: 'pw-PLAIN-1', privateKey: 'key-PLAIN-2', passphrase: 'phrase-PLAIN-3' }

  test('the screen is told only whether one exists, and inside the server it can be opened again', async () => {
    const a = open()
    const c = await a.connections.create(input({ auth: 'key', secrets }))
    expect(c.saved).toEqual({ password: true, privateKey: true, passphrase: true })
    expect(JSON.stringify(a.connections.list())).not.toMatch(/PLAIN/)
    a.store.close()
    const b = open(a.dir)
    expect(await b.connections.secrets(c.id)).toEqual(secrets)
  })

  test('there is no plain text in the DB file', async () => {
    const { dir, store, connections } = open()
    const c = await connections.create(input({ auth: 'key', secrets }))
    await connections.update(c.id, { secrets: { password: 'pw-PLAIN-4' } })
    store.close()
    const files = readdirSync(dir)
    expect(files).toContain('pitter.db')
    for (const f of files) expect(readFileSync(join(dir, f)).includes('PLAIN'), f).toBe(false)
  })

  test('a single one can be changed or deleted', async () => {
    const { connections } = open()
    const c = await connections.create(input({ auth: 'key', secrets }))
    const next = await connections.update(c.id, { secrets: { password: null, passphrase: 'new-phrase' } })
    expect(next.saved).toEqual({ password: false, privateKey: true, passphrase: true })
    expect(await connections.secrets(c.id)).toEqual({ privateKey: 'key-PLAIN-2', passphrase: 'new-phrase' })
  })

  test('deleting a connection deletes its secret values too', async () => {
    const { store, connections } = open()
    const c = await connections.create(input({ secrets: { password: 'pw-PLAIN-1' } }))
    expect(store.connectionSecrets.list()).toHaveLength(1)
    connections.remove(c.id)
    expect(store.connectionSecrets.list()).toEqual([])
    expect(store.connections.list()).toEqual([])
  })

  test('without a keychain, refuses to save and leaves no plain text', async () => {
    const { store, connections } = open(undefined, null)
    expect(await code(() => connections.create(input({ secrets: { password: 'pw-PLAIN-1' } })))).toBe('no_keychain')
    expect(connections.list()).toEqual([])
    expect(store.connectionSecrets.list()).toEqual([])
    // A connection without secret values can be created.
    const c = await connections.create(input())
    expect(await code(() => connections.update(c.id, { secrets: { password: 'x' } }))).toBe('no_keychain')
    expect(await connections.secrets(c.id)).toEqual({})
    // Deleting works without a keychain too.
    await connections.update(c.id, { secrets: { password: null } })
  })

  test('opened without a keychain, a saved value is no_keychain', async () => {
    const a = open()
    const c = await a.connections.create(input({ secrets: { password: 'pw-PLAIN-1' } }))
    a.store.close()
    const b = open(a.dir, null)
    expect(b.connections.get(c.id).saved.password).toBe(true)
    expect(await code(() => b.connections.secrets(c.id))).toBe('no_keychain')
  })

  test('a value that cannot be opened is secret_unreadable, and the error text does not hold the value', async () => {
    const a = open()
    const c = await a.connections.create(input({ secrets: { password: 'pw-PLAIN-1' } }))
    a.store.close()
    const broken: SecretBox = { seal: box.seal, open: async () => Promise.reject(new Error('pw-PLAIN-1')) }
    const b = open(a.dir, broken)
    const e = await b.connections.secrets(c.id).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(ConnectionRefused)
    expect((e as ConnectionRefused).code).toBe('secret_unreadable')
    expect(String(e)).not.toContain('PLAIN')
  })

  test('nothing changes when sealing fails', async () => {
    const failing: SecretBox = { seal: async () => Promise.reject(new Error('keychain refused')), open: box.open }
    const { connections } = open(undefined, failing)
    await expect(connections.create(input({ secrets: { password: 'x' } }))).rejects.toThrow('keychain refused')
    expect(connections.list()).toEqual([])
  })
})

describe('host keys', () => {
  test('reads a stored key again after reopening, and overwrites it with a changed key', async () => {
    const a = open()
    const c = await a.connections.create(input())
    expect(a.connections.hostKey(c.id)).toBeUndefined()
    a.connections.trustHostKey(c.id, key('A'))
    a.store.close()
    const b = open(a.dir)
    expect(b.connections.hostKey(c.id)).toEqual(key('A'))
    b.connections.trustHostKey(c.id, key('B'))
    expect(b.connections.hostKey(c.id)).toEqual(key('B'))
    expect(b.store.connectionHostKeys.list()).toHaveLength(1)
  })

  test('connections to the same server share the key, ignoring case', async () => {
    const { connections } = open()
    const a = await connections.create(input({ name: 'a' }))
    const b = await connections.create(input({ name: 'b', host: 'WEB.example.com', user: 'root' }))
    const other = await connections.create(input({ name: 'c', port: 2222 }))
    connections.trustHostKey(a.id, key('A'))
    expect(connections.hostKey(b.id)).toEqual(key('A'))
    expect(connections.hostKey(other.id)).toBeUndefined()
  })

  test('changing the address does not follow the key of the old server', async () => {
    const { store, connections } = open()
    const c = await connections.create(input())
    connections.trustHostKey(c.id, key('A'))
    await connections.update(c.id, { host: 'other.example.com' })
    expect(connections.hostKey(c.id)).toBeUndefined()
    // An old key that nobody uses is deleted.
    expect(store.connectionHostKeys.list()).toEqual([])
  })

  test('deleting a connection keeps the key when another connection uses the same server', async () => {
    const { store, connections } = open()
    const a = await connections.create(input({ name: 'a' }))
    const b = await connections.create(input({ name: 'b' }))
    connections.trustHostKey(a.id, key('A'))
    connections.remove(a.id)
    expect(connections.hostKey(b.id)).toEqual(key('A'))
    connections.remove(b.id)
    expect(store.connectionHostKeys.list()).toEqual([])
  })
})

describe('resealing secrets', () => {
  test('saves only the changed secrets and keeps them after reopening', async () => {
    const { connections, dir } = open()
    const a = await connections.create(input({ auth: 'password', secrets: { password: 'one' } }))
    const b = await connections.create(input({ name: 'b', auth: 'password', secrets: { password: 'two' } }))
    const seen: string[] = []
    await connections.reseal(async (data) => {
      const text = await box.open(data)
      seen.push(text)
      return text === 'one' ? box.seal('changed') : undefined
    })
    expect(seen.toSorted()).toEqual(['one', 'two'])
    const again = open(dir).connections
    expect(await again.secrets(a.id)).toEqual({ password: 'changed' })
    expect(await again.secrets(b.id)).toEqual({ password: 'two' })
  })

  test('does not bring back secrets edited or removed meanwhile', async () => {
    const { connections, dir } = open()
    const a = await connections.create(input({ auth: 'password', secrets: { password: 'old' } }))
    const b = await connections.create(input({ name: 'b', auth: 'password', secrets: { password: 'old' } }))
    await connections.reseal(async () => {
      await connections.update(a.id, { secrets: { password: 'new' } })
      if (connections.list().some((c) => c.id === b.id)) connections.remove(b.id)
      return box.seal('overwritten')
    })
    const again = open(dir)
    expect(await again.connections.secrets(a.id)).toEqual({ password: 'new' })
    expect(again.store.connectionSecrets.list().map((s) => s.id)).toEqual([a.id])
  })
})
