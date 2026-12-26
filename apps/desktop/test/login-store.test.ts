import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createLoginStore, type Cipher, type Login } from '../src/login-store.js'

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'krill-login-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const flip = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a))
const plain: Cipher = { seal: async (t) => flip(Buffer.from(t)), open: async (b) => flip(b).toString() }
const cookie = { name: 'sid', value: 'secret-value', domain: 'a.example', path: '/', secure: true }
const login: Login = { cookies: [cookie], storage: { 'https://a.example': [['token', 'secret-token']] } }
const EMPTY: Login = { cookies: [], storage: {} }

function rig(cipher: Cipher | undefined = plain, read: () => Login = () => login) {
  const file = join(dir, 'browser-login')
  const states: string[] = []
  const restored: Login[] = []
  const store = createLoginStore({
    file,
    cipher,
    read: async () => read(),
    restore: async (l) => void restored.push(l),
    state: (s) => void states.push(s),
    waitMs: 40,
    saveMs: 10,
  })
  return { file, states, restored, store }
}
async function saved() {
  const r = rig()
  await r.store.ready()
  r.store.touch()
  await r.store.flush()
  return r.file
}

test('saves encrypted and restores after a restart', async () => {
  const file = await saved()
  expect(readFileSync(file).toString('latin1')).not.toMatch(/secret|a\.example/)
  expect(statSync(file).mode & 0o777).toBe(0o600)
  const r = rig()
  await r.store.ready()
  expect(r.restored).toEqual([login])
  expect(r.states).toEqual([])
})

test('collects changes briefly before saving', async () => {
  let reads = 0
  const r = rig(plain, () => (reads++, login))
  await r.store.ready()
  for (let i = 0; i < 5; i++) r.store.touch()
  await expect.poll(() => existsSync(r.file)).toBe(true)
  expect(reads).toBe(1)
})

test('does not call the key before it is used', async () => {
  const file = await saved()
  const calls: string[] = []
  rig({ seal: async () => (calls.push('seal'), Buffer.alloc(0)), open: async () => (calls.push('open'), '') })
  await sleep(60)
  expect(calls).toEqual([])
  expect(existsSync(file)).toBe(true)
})

test('starts first when the key opens late, and does not overwrite the file meanwhile', async () => {
  const file = await saved()
  const before = readFileSync(file)
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  const r = rig({ ...plain, open: async (b) => (await gate, plain.open(b)) }, () => EMPTY)
  await r.store.ready()
  expect(r.states).toEqual(['locked'])
  expect(r.restored).toEqual([])
  r.store.touch()
  await r.store.flush()
  expect(readFileSync(file)).toEqual(before)
  open()
  await expect.poll(() => r.states).toEqual(['locked', 'ready'])
  expect(r.restored).toEqual([login])
})

test('works without logins when the key is refused, and keeps the saved file', async () => {
  const file = await saved()
  const before = readFileSync(file)
  const r = rig({ ...plain, open: async () => Promise.reject(new Error('refused')) }, () => EMPTY)
  await r.store.ready()
  r.store.touch()
  await r.store.flush()
  expect(r.states).toEqual(['off'])
  expect(readFileSync(file)).toEqual(before)
  // Choosing to start over deletes it and saves again.
  r.store.reset()
  expect(existsSync(file)).toBe(false)
  r.store.touch()
  await r.store.flush()
  expect(r.states).toEqual(['off', 'ready'])
  expect(existsSync(file)).toBe(true)
})

test('treats a broken file like a refusal', async () => {
  const file = await saved()
  writeFileSync(file, flip(Buffer.from('{"v":9}')))
  const r = rig()
  await r.store.ready()
  expect([r.states, r.restored]).toEqual([['off'], []])
  expect(existsSync(file)).toBe(true)
})

test('does not save when it cannot encrypt, and reports it', async () => {
  const r = rig({ ...plain, seal: async () => Promise.reject(new Error('refused')) })
  await r.store.ready()
  r.store.touch()
  await r.store.flush()
  expect(r.states).toEqual(['off'])
  expect(existsSync(r.file)).toBe(false)
})

test('does not wait on quit even if the key does not answer', async () => {
  const r = rig({ ...plain, seal: () => new Promise(() => {}) })
  await r.store.ready()
  r.store.touch()
  const at = Date.now()
  await r.store.flush(50)
  expect(Date.now() - at).toBeLessThan(1000)
})

test('does not save in a run without encryption', async () => {
  const r = rig(undefined)
  const store = createLoginStore({
    file: r.file,
    cipher: undefined,
    read: async () => login,
    restore: async () => {},
    state: () => {},
  })
  await store.ready()
  store.touch()
  await store.flush()
  expect(existsSync(r.file)).toBe(false)
})

test('saves the current values on quit even without a change event', async () => {
  let now = login
  const r = rig(plain, () => now)
  await r.store.ready()
  r.store.touch()
  await expect.poll(() => existsSync(r.file)).toBe(true)
  now = { cookies: [], storage: { 'https://a.example': [['token', 'new-token']] } }
  await r.store.flush()
  expect(await plain.open(readFileSync(r.file))).toContain('new-token')
})

test('leaves the file alone on quit if it was never used', async () => {
  const r = rig()
  await r.store.flush()
  expect(existsSync(r.file)).toBe(false)
})

test('also saves what changed while the key was opening late', async () => {
  const file = await saved()
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  const r = rig({ ...plain, open: async (b) => (await gate, plain.open(b)) }, () => EMPTY)
  await r.store.ready()
  r.store.touch()
  await sleep(30)
  open()
  await expect.poll(async () => plain.open(readFileSync(file))).not.toContain('secret-token')
})
