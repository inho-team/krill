import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { Cipher } from '../src/login-store.js'
import { moveKeys } from '../src/move-keys.js'
import { isNew, OldKeyError, withOldKeys, type OldKeys } from '../src/old-key.js'

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'pitter-move-keys-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** `이름|글`로 잠근 흉내. denied에 든 키는 확인 창에 답하지 않은 것이다. */
function setup(items: string[], denied: string[] = []) {
  const left = new Set(items)
  const old: OldKeys = {
    left: async () => [...left],
    open: async (name, data) => {
      if (denied.includes(name)) throw new OldKeyError(false)
      const [key, text] = data.toString().split('|')
      if (key !== name || text === undefined) throw new OldKeyError(true)
      return text
    },
    remove: async (name) => void left.delete(name),
  }
  const raw: Cipher = { seal: async (t) => Buffer.from(`새|${t}`), open: async (d) => d.toString().slice(2) }
  const db: Record<string, Buffer> = {}
  const run = (cipher: Cipher = withOldKeys(raw, old)) =>
    moveKeys({
      dir,
      cipher,
      old,
      secrets: async (reseal) => {
        for (const [k, v] of Object.entries(db)) db[k] = (await reseal(v)) ?? v
      },
    })
  return { left, old, db, run, denied, cipher: withOldKeys(raw, old) }
}
const put = (name: string, text: string) => writeFileSync(join(dir, name), text)
const get = (name: string) => readFileSync(join(dir, name))

test('열지 않은 프로필과 기기의 파일까지 모두 옮긴 뒤 이전 키를 지운다', async () => {
  const s = setup(['Pitter', 'krill'])
  const files = [
    'browser-login',
    'browser-login-work',
    'browser-login-work-at-host',
    'browser-passwords',
    'browser-passwords-work',
    'google-calendar.enc',
  ]
  for (const f of files) put(f, `Pitter|{"f":"${f}"}`)
  put('browser-login-old', 'krill|{"f":"browser-login-old"}')
  s.db.password = Buffer.from('Pitter|hunter-secret')
  expect(await s.run()).toBe('moved')
  for (const f of [...files, 'browser-login-old']) {
    expect(isNew(get(f)), f).toBe(true)
    expect(await s.cipher.open(get(f))).toBe(`{"f":"${f}"}`)
  }
  expect(await s.cipher.open(s.db.password)).toBe('hunter-secret')
  expect([...s.left]).toEqual([])
  expect(readdirSync(dir).filter((f) => f.endsWith('.moving'))).toEqual([])
  // 다음에 켤 때는 할 일이 없다.
  expect(await s.run()).toBe('none')
})

test('잠긴 파일이 아닌 것은 건드리지 않는다', async () => {
  const s = setup(['Pitter'])
  const others = [
    'browser-passwords.json',
    'browser-login.next',
    'browser-passwords.broken-1',
    'pitter.db',
    'network.json',
  ]
  for (const f of others) put(f, 'Pitter|{"v":1}')
  mkdirSync(join(dir, 'browser-login-dir'))
  expect(await s.run()).toBe('moved')
  for (const f of others) expect(get(f).toString(), f).toBe('Pitter|{"v":1}')
})

test('확인 창에 답하지 않은 키가 있으면 이전 키를 하나도 지우지 않고, 다음에 이어서 한다', async () => {
  const s = setup(['Pitter', 'krill'], ['krill'])
  put('browser-login', 'Pitter|{"v":1}')
  put('browser-passwords', 'krill|{"v":2}')
  expect(await s.run()).toBe('later')
  expect(isNew(get('browser-login'))).toBe(true)
  expect(get('browser-passwords').toString()).toBe('krill|{"v":2}')
  expect([...s.left]).toEqual(['Pitter', 'krill'])
  s.denied.length = 0
  expect(await s.run()).toBe('moved')
  expect(await s.cipher.open(get('browser-passwords'))).toBe('{"v":2}')
  expect([...s.left]).toEqual([])
})

test('이미 깨져 있던 파일은 그대로 두고 넘어간다', async () => {
  const s = setup(['Pitter'])
  put('browser-login', '깨진 파일')
  put('browser-passwords', 'Pitter|JSON이 아니다')
  put('google-calendar.enc', 'Pitter|{"v":1}')
  expect(await s.run()).toBe('moved')
  expect(get('browser-login').toString()).toBe('깨진 파일')
  expect(get('browser-passwords').toString()).toBe('Pitter|JSON이 아니다')
  expect(isNew(get('google-calendar.enc'))).toBe(true)
})

test('옮기는 사이에 저장하거나 지운 파일은 그쪽을 남긴다', async () => {
  const s = setup(['Pitter'])
  put('browser-login', 'Pitter|{"v":"이전"}')
  put('browser-passwords', 'Pitter|{"v":"이전"}')
  const fresh = await s.cipher.seal('{"v":"새로 저장"}')
  const slow: Cipher = {
    ...s.cipher,
    seal: async (t) => {
      writeFileSync(join(dir, 'browser-login'), fresh)
      rmSync(join(dir, 'browser-passwords'), { force: true })
      return s.cipher.seal(t)
    },
  }
  // 첫 파일을 잠그는 동안 둘 다 바뀐다. 두 번째 파일은 이미 없다.
  expect(await s.run(slow)).toBe('moved')
  expect(get('browser-login').equals(fresh)).toBe(true)
  expect(readdirSync(dir)).toEqual(['browser-login'])
})

test('새 키로 잠그지 못하거나 다르게 열리면 파일과 이전 키를 그대로 둔다', async () => {
  const s = setup(['Pitter'])
  put('browser-login', 'Pitter|{"v":1}')
  await expect(s.run({ ...s.cipher, seal: async () => Promise.reject(new Error('잠금')) })).rejects.toThrow('잠금')
  await expect(s.run({ ...s.cipher, open: async () => '{"v":9}' })).rejects.toThrow('다르게')
  expect(get('browser-login').toString()).toBe('Pitter|{"v":1}')
  expect([...s.left]).toEqual(['Pitter'])
})
