import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { ConnectionCreate, Connection, type HostKey } from '@pitter/protocol'
import { ConnectionRefused, ConnectionsStore } from '../src/connections/connections-store.js'
import type { SecretBox } from '../src/shared/secret-box.js'
import { openStore } from '../src/storage/store.js'

/** 키체인 대신 쓴다. 평문이 그대로 남지 않게 뒤집어 16진수로 바꾼다. */
const box: SecretBox = {
  seal: async (text) => Buffer.from(Buffer.from([...text].reverse().join('')).toString('hex')),
  open: async (data) => [...Buffer.from(data.toString(), 'hex').toString()].reverse().join(''),
}

/** b가 null이면 키체인이 없는 실행이다. */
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
  ConnectionCreate.parse({ name: '웹', kind: 'ssh', host: 'web.example.com', user: 'deploy', auth: 'agent', ...over })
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

describe('연결 목록', () => {
  test('만들고 다시 열어 읽는다', async () => {
    const a = open()
    const made = await a.connections.create(input({ group: '운영', production: true }))
    expect(Connection.safeParse(made).success).toBe(true)
    a.store.close()
    const b = open(a.dir)
    expect(b.connections.list()).toEqual([made])
    expect(b.connections.get(made.id)).toMatchObject({ name: '웹', port: 22, group: '운영', production: true })
  })

  test('고칠 때 없는 칸은 두고 null은 지운다', async () => {
    const { connections } = open()
    const c = await connections.create(input({ group: '운영', color: '#ff0000' }))
    const next = await connections.update(c.id, { name: '웹 2', group: null })
    expect(next).toMatchObject({ name: '웹 2', color: '#ff0000', host: 'web.example.com' })
    expect(next.group).toBeUndefined()
  })

  test('없는 연결은 not_found다', async () => {
    const { connections } = open()
    expect(await code(() => connections.get('x'))).toBe('not_found')
    expect(await code(() => connections.update('x', { name: 'a' }))).toBe('not_found')
    expect(await code(() => connections.remove('x'))).toBe('not_found')
  })

  test('바뀌면 알린다', async () => {
    const { connections } = open()
    const changed = vi.fn()
    connections.on('changed', changed)
    const c = await connections.create(input())
    await connections.update(c.id, { name: 'b' })
    connections.remove(c.id)
    expect(changed).toHaveBeenCalledTimes(3)
  })

  test('키 인증으로 바꾸려면 키가 있어야 한다', async () => {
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

describe('거쳐 가는 연결', () => {
  test('없는 연결, 자기 자신, 돌아오는 길은 받지 않는다', async () => {
    const { connections } = open()
    const a = await connections.create(input({ name: 'a' }))
    const b = await connections.create(input({ name: 'b', via: a.id }))
    expect(await code(() => connections.create(input({ via: 'nope' })))).toBe('bad_input')
    expect(await code(() => connections.update(a.id, { via: a.id }))).toBe('bad_input')
    expect(await code(() => connections.update(a.id, { via: b.id }))).toBe('bad_input')
    expect(connections.get(a.id).via).toBeUndefined()
  })

  test('다른 연결이 거쳐 가는 연결은 지우지 못한다', async () => {
    const { connections } = open()
    const a = await connections.create(input({ name: 'a' }))
    const b = await connections.create(input({ name: 'b', via: a.id }))
    expect(await code(() => connections.remove(a.id))).toBe('in_use')
    await connections.update(b.id, { via: null })
    connections.remove(a.id)
    expect(connections.list().map((c) => c.name)).toEqual(['b'])
  })
})

describe('비밀값', () => {
  const secrets = { password: 'pw-PLAIN-1', privateKey: 'key-PLAIN-2', passphrase: 'phrase-PLAIN-3' }

  test('화면에는 있는지만 알리고, 서버 안에서는 다시 연다', async () => {
    const a = open()
    const c = await a.connections.create(input({ auth: 'key', secrets }))
    expect(c.saved).toEqual({ password: true, privateKey: true, passphrase: true })
    expect(JSON.stringify(a.connections.list())).not.toMatch(/PLAIN/)
    a.store.close()
    const b = open(a.dir)
    expect(await b.connections.secrets(c.id)).toEqual(secrets)
  })

  test('DB 파일에 평문이 없다', async () => {
    const { dir, store, connections } = open()
    const c = await connections.create(input({ auth: 'key', secrets }))
    await connections.update(c.id, { secrets: { password: 'pw-PLAIN-4' } })
    store.close()
    const files = readdirSync(dir)
    expect(files).toContain('pitter.db')
    for (const f of files) expect(readFileSync(join(dir, f)).includes('PLAIN'), f).toBe(false)
  })

  test('하나만 바꾸거나 지울 수 있다', async () => {
    const { connections } = open()
    const c = await connections.create(input({ auth: 'key', secrets }))
    const next = await connections.update(c.id, { secrets: { password: null, passphrase: 'new-phrase' } })
    expect(next.saved).toEqual({ password: false, privateKey: true, passphrase: true })
    expect(await connections.secrets(c.id)).toEqual({ privateKey: 'key-PLAIN-2', passphrase: 'new-phrase' })
  })

  test('연결을 지우면 비밀값도 지운다', async () => {
    const { store, connections } = open()
    const c = await connections.create(input({ secrets: { password: 'pw-PLAIN-1' } }))
    expect(store.connectionSecrets.list()).toHaveLength(1)
    connections.remove(c.id)
    expect(store.connectionSecrets.list()).toEqual([])
    expect(store.connections.list()).toEqual([])
  })

  test('키체인이 없으면 저장을 거절하고 평문으로 남기지 않는다', async () => {
    const { store, connections } = open(undefined, null)
    expect(await code(() => connections.create(input({ secrets: { password: 'pw-PLAIN-1' } })))).toBe('no_keychain')
    expect(connections.list()).toEqual([])
    expect(store.connectionSecrets.list()).toEqual([])
    // 비밀값이 없는 연결은 만들 수 있다.
    const c = await connections.create(input())
    expect(await code(() => connections.update(c.id, { secrets: { password: 'x' } }))).toBe('no_keychain')
    expect(await connections.secrets(c.id)).toEqual({})
    // 지우기는 키체인 없이도 된다.
    await connections.update(c.id, { secrets: { password: null } })
  })

  test('키체인 없이 열면 저장해 둔 값은 no_keychain이다', async () => {
    const a = open()
    const c = await a.connections.create(input({ secrets: { password: 'pw-PLAIN-1' } }))
    a.store.close()
    const b = open(a.dir, null)
    expect(b.connections.get(c.id).saved.password).toBe(true)
    expect(await code(() => b.connections.secrets(c.id))).toBe('no_keychain')
  })

  test('열지 못한 값은 secret_unreadable이고 오류 글에 값이 없다', async () => {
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

  test('잠그다 실패하면 아무것도 바뀌지 않는다', async () => {
    const failing: SecretBox = { seal: async () => Promise.reject(new Error('키체인 거절')), open: box.open }
    const { connections } = open(undefined, failing)
    await expect(connections.create(input({ secrets: { password: 'x' } }))).rejects.toThrow('키체인 거절')
    expect(connections.list()).toEqual([])
  })
})

describe('호스트 키', () => {
  test('받아 둔 키를 다시 열어 읽고, 바뀐 키로 덮어쓴다', async () => {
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

  test('같은 서버를 가리키는 연결은 키를 함께 쓴다. 대소문자는 가리지 않는다', async () => {
    const { connections } = open()
    const a = await connections.create(input({ name: 'a' }))
    const b = await connections.create(input({ name: 'b', host: 'WEB.example.com', user: 'root' }))
    const other = await connections.create(input({ name: 'c', port: 2222 }))
    connections.trustHostKey(a.id, key('A'))
    expect(connections.hostKey(b.id)).toEqual(key('A'))
    expect(connections.hostKey(other.id)).toBeUndefined()
  })

  test('주소를 바꾸면 옛 서버의 키를 따라가지 않는다', async () => {
    const { store, connections } = open()
    const c = await connections.create(input())
    connections.trustHostKey(c.id, key('A'))
    await connections.update(c.id, { host: 'other.example.com' })
    expect(connections.hostKey(c.id)).toBeUndefined()
    // 아무도 쓰지 않는 옛 키는 지운다.
    expect(store.connectionHostKeys.list()).toEqual([])
  })

  test('연결을 지워도 같은 서버의 다른 연결이 있으면 키를 남긴다', async () => {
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
