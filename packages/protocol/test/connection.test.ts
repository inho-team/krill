import { describe, expect, test } from 'vitest'
import { Connection, ConnectionCreate, ConnectionUpdate, HostKey, HostKeyQuestion } from '../src/index.js'

const base = { name: '웹 서버', kind: 'ssh', host: 'web.example.com', user: 'deploy', auth: 'agent' }
const key = { algorithm: 'ssh-ed25519', fingerprint: `SHA256:${'A'.repeat(43)}` }

describe('연결 형식', () => {
  test('포트와 운영 표시의 기본값을 채운다', () => {
    expect(ConnectionCreate.parse(base)).toMatchObject({ port: 22, production: false })
  })

  test('모르는 종류와 인증 방식은 받지 않는다', () => {
    expect(ConnectionCreate.safeParse({ ...base, kind: 'telnet' }).success).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, auth: 'none' }).success).toBe(false)
  })

  test('주소와 사용자 이름에 공백이나 줄바꿈을 받지 않는다', () => {
    for (const host of ['a b', 'a\nb', '', ' a'])
      expect(ConnectionCreate.safeParse({ ...base, host }).success, JSON.stringify(host)).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, user: 'root -oProxyCommand=x' }).success).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, host: '2001:db8::1' }).success).toBe(true)
  })

  test('포트는 1에서 65535까지다', () => {
    for (const port of [0, 65536, 22.5]) expect(ConnectionCreate.safeParse({ ...base, port }).success).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, port: 2222 }).success).toBe(true)
  })

  test('키 인증은 키 파일의 경로나 내용이 있어야 한다', () => {
    expect(ConnectionCreate.safeParse({ ...base, auth: 'key' }).success).toBe(false)
    expect(ConnectionCreate.safeParse({ ...base, auth: 'key', keyPath: '~/.ssh/id_ed25519' }).success).toBe(true)
    expect(ConnectionCreate.safeParse({ ...base, auth: 'key', secrets: { privateKey: 'k' } }).success).toBe(true)
  })

  test('화면에 주는 연결에는 비밀값 칸이 없다', () => {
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

  test('고칠 때 null은 지우기다', () => {
    const patch = ConnectionUpdate.parse({ group: null, via: null, secrets: { password: null, passphrase: 'p' } })
    expect(patch).toEqual({ group: null, via: null, secrets: { password: null, passphrase: 'p' } })
    expect(ConnectionUpdate.safeParse({ kind: 'ssh' }).success).toBe(false)
  })

  test('지문은 SHA256 꼴만 받는다', () => {
    expect(HostKey.safeParse(key).success).toBe(true)
    expect(HostKey.safeParse({ ...key, fingerprint: 'MD5:aa:bb' }).success).toBe(false)
    expect(HostKey.safeParse({ ...key, fingerprint: `SHA256:${'A'.repeat(43)}=` }).success).toBe(false)
  })

  test('바뀐 키를 물을 때는 받아 둔 키가 있어야 한다', () => {
    expect(HostKeyQuestion.safeParse({ kind: 'first', connectionId: 'c1', seen: key }).success).toBe(true)
    expect(HostKeyQuestion.safeParse({ kind: 'changed', connectionId: 'c1', seen: key }).success).toBe(false)
    expect(HostKeyQuestion.safeParse({ kind: 'changed', connectionId: 'c1', seen: key, previous: key }).success).toBe(
      true,
    )
  })
})
