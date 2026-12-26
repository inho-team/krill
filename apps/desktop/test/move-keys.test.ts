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

/** Fakes sealing as `name|text`. The user did not allow the keys in denied. */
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
  const raw: Cipher = { seal: async (t) => Buffer.from(`new|${t}`), open: async (d) => d.toString().slice(4) }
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

test('moves every file, including unopened profiles and devices, and then deletes the old keys', async () => {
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
  // Nothing is left to do on the next launch.
  expect(await s.run()).toBe('none')
})

test('leaves files that are not sealed alone', async () => {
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

test('keeps every old key when the user did not allow one, and continues on the next launch', async () => {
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

test('skips files that were already broken', async () => {
  const s = setup(['Pitter'])
  put('browser-login', 'broken file')
  put('browser-passwords', 'Pitter|not json')
  put('google-calendar.enc', 'Pitter|{"v":1}')
  expect(await s.run()).toBe('moved')
  expect(get('browser-login').toString()).toBe('broken file')
  expect(get('browser-passwords').toString()).toBe('Pitter|not json')
  expect(isNew(get('google-calendar.enc'))).toBe(true)
})

test('keeps what the app saved or deleted during the move', async () => {
  const s = setup(['Pitter'])
  put('browser-login', 'Pitter|{"v":"old"}')
  put('browser-passwords', 'Pitter|{"v":"old"}')
  const fresh = await s.cipher.seal('{"v":"fresh"}')
  const slow: Cipher = {
    ...s.cipher,
    seal: async (t) => {
      writeFileSync(join(dir, 'browser-login'), fresh)
      rmSync(join(dir, 'browser-passwords'), { force: true })
      return s.cipher.seal(t)
    },
  }
  // Both files change while the first one is being sealed. The second one is already gone.
  expect(await s.run(slow)).toBe('moved')
  expect(get('browser-login').equals(fresh)).toBe(true)
  expect(readdirSync(dir)).toEqual(['browser-login'])
})

test('keeps the file and the old key when sealing fails or the result opens differently', async () => {
  const s = setup(['Pitter'])
  put('browser-login', 'Pitter|{"v":1}')
  await expect(s.run({ ...s.cipher, seal: async () => Promise.reject(new Error('locked')) })).rejects.toThrow('locked')
  await expect(s.run({ ...s.cipher, open: async () => '{"v":9}' })).rejects.toThrow('differently')
  expect(get('browser-login').toString()).toBe('Pitter|{"v":1}')
  expect([...s.left]).toEqual(['Pitter'])
})
