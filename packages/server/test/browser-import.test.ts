// The tests read only data made in a temporary folder. They do not touch real browsers or the keychain.
import { spawnSync } from 'node:child_process'
import { createCipheriv, createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { BrowserImporter } from '../src/browser/browser-import/index.js'
import { chromiumKey, firefoxPlace, parseCookieFile } from '../src/browser/browser-import/cookies.js'
import { unpackMozLz4 } from '../src/browser/browser-import/lz4.js'
import { sweepCopies } from '../src/browser/browser-import/snapshot.js'
import { readProfilesIni } from '../src/browser/browser-import/sources.js'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

let home: string
beforeEach(() => void (home = mkdtempSync(join(tmpdir(), 'pitter-import-test-'))))
afterEach(() => rmSync(home, { recursive: true, force: true }))

const LATER = Math.floor(Date.now() / 1000) + 86_400
const put = (path: string, data: string | Buffer) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}
const db = (path: string, ...sql: string[]) => {
  mkdirSync(dirname(path), { recursive: true })
  const d = new DatabaseSync(path)
  for (const s of sql) d.exec(s)
  return d
}
function rig(secret = vi.fn(async () => 'password')) {
  const fake = fakeBrowser()
  const settings = new Map<string, unknown>()
  const store = {
    getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
    setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
  }
  const browser = new BrowserService({ store, host: fake.host, pitterPorts: () => [47800] })
  return { fake, browser, secret, importer: new BrowserImporter({ browser, home, secret }) }
}

const CHROME = 'Library/Application Support/Google/Chrome'
function chrome(schema = 24) {
  const key = chromiumKey('password')
  const seal = (host: string, value: string, tag = 'v10') => {
    const c = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
    const hash = schema >= 24 ? createHash('sha256').update(host).digest() : Buffer.alloc(0)
    return Buffer.concat([Buffer.from(tag), c.update(Buffer.concat([hash, Buffer.from(value)])), c.final()])
  }
  put(
    join(home, CHROME, 'Local State'),
    JSON.stringify({
      profile: {
        last_used: 'Profile 1',
        info_cache: {
          Default: { name: 'Me' },
          'Profile 1': { name: 'Work', user_name: 'me@x.example' },
          '../outside': {},
        },
      },
    }),
  )
  db(join(home, CHROME, 'Default', 'Cookies'), 'CREATE TABLE cookies (a)').close()
  const d = db(
    join(home, CHROME, 'Profile 1', 'Network', 'Cookies'),
    'CREATE TABLE meta (key TEXT, value TEXT)',
    `INSERT INTO meta VALUES ('version', '${schema}')`,
    `CREATE TABLE cookies (host_key, name, value, encrypted_value BLOB, path, is_secure INTEGER, is_httponly INTEGER,
      samesite INTEGER, expires_utc INTEGER, top_frame_site_key)`,
  )
  const add = d.prepare('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS INTEGER), ?)')
  const row = (host: string, name: string, sealed: Buffer, o: { at?: number; same?: number; part?: string } = {}) =>
    add.run(
      host,
      name,
      '',
      sealed,
      '/',
      1,
      1,
      o.same ?? 1,
      String(((o.at ?? LATER) + 11_644_473_600) * 1e6),
      o.part ?? '',
    )
  return { d, seal, row }
}

test('decrypts Chrome cookies and puts them in the chosen profile', async () => {
  const { d, seal, row } = chrome()
  row('.github.com', 'who', seal('.github.com', '나'))
  row('app.example.com', 'sid', seal('app.example.com', 'abc'))
  row('.github.com', 'old', seal('.github.com', 'x'), { at: 1000 })
  row('.google.com', 'AEC', seal('.google.com', 'x'))
  row('.github.com', 'chips', seal('.github.com', 'x'), { part: 'https://top.example' })
  // One with the hash of another host is the same as one decrypted with the wrong key.
  row('.linear.app', 'wrong', seal('.other.app', 'x'))
  row('.linear.app', 'bound', seal('.linear.app', 'x', 'v20'))
  d.close()
  const t = rig()
  expect(await t.importer.sources()).toEqual([
    {
      id: 'chrome',
      name: 'Google Chrome',
      profiles: [
        { id: 'Profile 1', name: 'Work', account: 'me@x.example' },
        { id: 'Default', name: 'Me' },
      ],
    },
  ])
  // The keychain is not opened while the sites are being chosen.
  expect(await t.importer.sites('chrome', 'Profile 1')).toEqual({
    sites: [
      { site: 'linear.app', cookies: 2 },
      { site: 'example.com', cookies: 1 },
      { site: 'github.com', cookies: 1 },
    ],
  })
  expect(t.secret).not.toHaveBeenCalled()
  const work = t.browser.createProfile('Work').id
  const base = { source: 'chrome', profile: 'Profile 1', into: work, history: false }
  expect(await t.importer.run({ ...base, cookies: true })).toEqual({ cookies: { imported: 2, skipped: 2, locked: 2 } })
  expect(t.secret).toHaveBeenCalledWith('Chrome Safe Storage', 'Chrome')
  expect(t.fake.calls.at(-1)).toBe(`add cookies .github.com who=나, app.example.com sid=abc in ${work}`)
  await t.importer.run({ ...base, into: 'default', cookies: true, sites: ['example.com'] })
  expect(t.fake.calls.at(-1)).toBe('add cookies app.example.com sid=abc in default')
  // No temporary copy is left behind.
  expect(readdirSync(tmpdir()).filter((f) => f.startsWith('pitter-import-') && !f.includes('-test-'))).toEqual([])
})

test('the old Chrome format has no hash, and the reason is given when the key cannot be had', async () => {
  const { d, seal, row } = chrome(20)
  row('a.example', 'k', seal('a.example', 'value'))
  d.close()
  const t = rig()
  const ask = { source: 'chrome', profile: 'Profile 1', into: 'default', cookies: true, history: false }
  expect(await t.importer.run(ask)).toEqual({ cookies: { imported: 1, skipped: 0, locked: 0 } })
  const no = rig(vi.fn(async () => Promise.reject(new Error('refused'))))
  expect(await no.importer.run(ask)).toEqual({ cookies: { failed: 'no_key' } })
  await expect(no.importer.run({ ...ask, profile: 'Profile 9' })).rejects.toMatchObject({ code: 'bad_request' })
  await expect(no.importer.run({ ...ask, into: 'none' })).resolves.toEqual({ cookies: { failed: 'no_key' } })
})

test('merges the browsing history with my own', async () => {
  const at = Date.now() - 60_000
  const micros = (ms: number) => `${(ms + 11_644_473_600_000) * 1000}`
  chrome().d.close()
  const d = db(
    join(home, CHROME, 'Profile 1', 'History'),
    'CREATE TABLE urls (url, title, visit_count INTEGER, hidden INTEGER, last_visit_time INTEGER)',
  )
  const add = d.prepare('INSERT INTO urls VALUES (?, ?, ?, ?, CAST(? AS INTEGER))')
  add.run('https://a.example/', 'A', 5, 0, micros(at))
  add.run('https://me:pw@b.example/', 'B', 1, 0, micros(at + 1000))
  add.run('chrome://settings/', 'Settings', 3, 0, micros(at))
  add.run('https://hidden.example/', 'H', 3, 1, micros(at))
  d.close()
  const t = rig()
  t.browser.history.visit('https://a.example/', 'My title')
  const done = await t.importer.run({
    source: 'chrome',
    profile: 'Profile 1',
    into: 'default',
    cookies: false,
    history: true,
  })
  expect(done).toEqual({ history: { imported: 1 } })
  const all = t.browser.history.find('', 10)
  expect(all.map((v) => [v.url, v.title, v.count])).toEqual([
    ['https://a.example/', 'My title', 5],
    ['https://b.example/', 'B', 1],
  ])
  expect(all[1]!.at).toBe(at + 1000)
})

test('reads saved cookies and session cookies from Firefox and leaves out those of containers', async () => {
  const base = join(home, 'Library/Application Support/Firefox')
  put(join(base, 'profiles.ini'), '[Profile0]\nName=Default\nIsRelative=1\nPath=Profiles/ab.default-release\n')
  const dir = join(base, 'Profiles/ab.default-release')
  const d = db(
    join(dir, 'cookies.sqlite'),
    `CREATE TABLE moz_cookies (name, value, host, path, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER,
      sameSite INTEGER, originAttributes)`,
  )
  const add = d.prepare('INSERT INTO moz_cookies VALUES (?, ?, ?, ?, ?, 1, 0, 0, ?)')
  add.run('a', '1', '.a.example', '/', LATER * 1000, '')
  add.run('a', '2', '.a.example', '/', LATER, '^userContextId=2')
  add.run('p', '3', '.a.example', '/', LATER, '^partitionKey=%28https%2Cb.example%29')
  d.close()
  const session = Buffer.from(JSON.stringify({ cookies: [{ host: 'a.example', name: 's', value: '4', path: '/' }] }))
  // An LZ4 block holding only uncompressed text.
  const head = Buffer.from([0xf0, session.length - 15])
  const size = Buffer.alloc(4)
  size.writeUInt32LE(session.length)
  put(
    join(dir, 'sessionstore-backups/recovery.jsonlz4'),
    Buffer.concat([Buffer.from('mozLz40\0'), size, head, session]),
  )
  const t = rig()
  expect(await t.importer.sources()).toEqual([
    { id: 'firefox', name: 'Firefox', profiles: [{ id: 'ab.default-release', name: 'Default' }] },
  ])
  const ask = { source: 'firefox', profile: 'ab.default-release', into: 'default', cookies: true, history: true }
  expect(await t.importer.run(ask)).toEqual({
    cookies: { imported: 2, skipped: 2, locked: 0 },
    history: { failed: 'empty' },
  })
  expect(t.fake.calls.at(-1)).toBe('add cookies a.example s=4, .a.example a=1 in default')
  expect(t.secret).not.toHaveBeenCalled()
})

test('reads the Safari cookie file, and tells about the permission when it is blocked', async () => {
  const strings = ['.s.example', 'who', '/', '나']
  const body = Buffer.concat(strings.map((s) => Buffer.from(`${s}\0`)))
  const c = Buffer.alloc(56 + body.length)
  c.writeUInt32LE(c.length, 0)
  c.writeUInt32LE(1 | 4 | (3 << 3), 8)
  let at = 56
  strings.forEach((s, i) => {
    c.writeUInt32LE(at, 16 + i * 4)
    at += Buffer.byteLength(s) + 1
  })
  c.writeDoubleLE(LATER - 978_307_200, 40)
  body.copy(c, 56)
  const page = Buffer.alloc(16)
  page.writeUInt32BE(0x100, 0)
  page.writeUInt32LE(1, 4)
  page.writeUInt32LE(16, 8)
  const head = Buffer.alloc(12)
  head.write('cook', 'latin1')
  head.writeUInt32BE(1, 4)
  head.writeUInt32BE(page.length + c.length, 8)
  const file = join(home, 'Library/Cookies/Cookies.binarycookies')
  put(file, Buffer.concat([head, page, c]))
  const t = rig()
  const ask = { source: 'safari', profile: 'default', into: 'default', cookies: true, history: false }
  expect(await t.importer.run(ask)).toEqual({ cookies: { imported: 1, skipped: 0, locked: 0 } })
  expect(t.fake.calls.at(-1)).toBe('add cookies .s.example who=나 in default')
  chmodSync(file, 0)
  expect(await t.importer.run(ask)).toEqual({ cookies: { failed: 'no_access' } })
  expect(await t.importer.sites('safari', 'default')).toEqual({ sites: [], failed: 'no_access' })
})

test('cookie files in the formats of extensions and Playwright are read', async () => {
  const cookies = [
    { domain: 'a.example', name: 'a', value: '1', hostOnly: false, secure: true, sameSite: 'None', expires: -1 },
    { domain: 'a.example', name: '__Host-b', value: '2', path: '/x', secure: true },
    { domain: 'a.example', name: 'c', value: '3', sameSite: 'no_restriction', expirationDate: LATER },
    { domain: 'a.example', name: 'old', value: '4', expires: 10 },
    { domain: 'a.example', name: 'bad;', value: '5' },
    { name: 'no-domain', value: '6' },
    null,
  ]
  const read = parseCookieFile(`\uFEFF${JSON.stringify({ cookies })}`)
  expect(read.skipped).toBe(3)
  expect(read.cookies).toMatchObject([
    { domain: '.a.example', name: 'a', sameSite: 'no_restriction' },
    { domain: 'a.example', name: '__Host-b', path: '/', hostOnly: true },
    // Without Secure, None cannot be used.
    { domain: 'a.example', name: 'c', sameSite: 'unspecified', hostOnly: true, expirationDate: LATER },
  ])
  const t = rig()
  expect(await t.importer.file('not it', 'default')).toEqual({ cookies: { failed: 'bad_file' } })
  expect(await t.importer.file('[]', 'default')).toEqual({ cookies: { failed: 'empty' } })
})

test('format pieces: overlapping repeats in LZ4, profiles.ini, the source attribute', () => {
  const size = Buffer.alloc(4)
  size.writeUInt32LE(12)
  const file = Buffer.concat([Buffer.from('mozLz40\0'), size, Buffer.from([0x25, 97, 98, 2, 0, 0x10, 99])])
  expect(unpackMozLz4(file).toString()).toBe('abababababac')
  expect(() => unpackMozLz4(Buffer.from('x'))).toThrow()
  expect(
    readProfilesIni(
      '[General]\nPath=ignored\n[Profile0]\nPath=a\nIsRelative=1\n[Profile1]\nPath=../b\nIsRelative=1\n[Profile2]\nPath=/c\nIsRelative=0\nName=Outside',
      '/base',
    ),
  ).toEqual([
    { name: 'a', dir: '/base/a' },
    { name: 'Outside', dir: '/c' },
  ])
  expect(firefoxPlace('')).toEqual({ part: '' })
  expect(firefoxPlace({ userContextId: 0, partitionKey: '' })).toEqual({ part: '' })
  expect(firefoxPlace('^privateBrowsingId=1')).toBeUndefined()
})

test('decrypts Chrome passwords and stores them, opening the keychain only once even together with cookies', async () => {
  const { d, seal, row } = chrome()
  row('.github.com', 'who', seal('.github.com', '나'))
  d.close()
  // Unlike cookies, passwords do not carry the hash of the host.
  const key = chromiumKey('password')
  const lock = (value: string, tag = 'v10') => {
    const c = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
    return Buffer.concat([Buffer.from(tag), c.update(value), c.final()])
  }
  const logins = (file: string) =>
    db(
      join(home, CHROME, 'Profile 1', file),
      `CREATE TABLE logins (origin_url, username_value, password_value BLOB, blacklisted_by_user INTEGER, scheme INTEGER,
        date_created INTEGER)`,
    )
  const local = logins('Login Data')
  const add = local.prepare('INSERT INTO logins VALUES (?, ?, ?, ?, ?, CAST(? AS INTEGER))')
  const at = String((1_700_000_000 + 11_644_473_600) * 1e6)
  add.run('https://a.example/login', 'me', lock('pass phrase'), 0, 0, at)
  add.run('https://never.example', '', Buffer.alloc(0), 1, 0, at)
  add.run('https://google.example', 'me', Buffer.alloc(0), 0, 0, at)
  add.run('https://basic.example', 'me', lock('x'), 0, 1, at)
  add.run('https://bound.example', 'me', lock('x', 'v20'), 0, 0, at)
  local.close()
  const account = logins('Login Data For Account')
  account
    .prepare('INSERT INTO logins VALUES (?, ?, ?, 0, 0, 0)')
    .run('https://a.example/login', 'me', lock('pass phrase'))
  account.close()
  const t = rig()
  const work = t.browser.createProfile('Work').id
  const run = { source: 'chrome', profile: 'Profile 1', into: work, history: false, passwords: true }
  expect(await t.importer.run({ ...run, cookies: true })).toMatchObject({
    cookies: { imported: 1 },
    passwords: { imported: 1, duplicates: 0, conflicts: 0, invalid: 0, locked: 1 },
  })
  expect(t.secret).toHaveBeenCalledTimes(1)
  expect(t.fake.calls.at(-1)).toBe(`add passwords https://a.example/login me=pass phrase in ${work}`)
  t.secret.mockRejectedValue(new Error('refused'))
  expect(await t.importer.run({ ...run, cookies: false })).toEqual({ passwords: { failed: 'no_key' } })
  expect(await t.importer.run({ ...run, profile: 'Default', cookies: false })).toEqual({
    passwords: { failed: 'empty' },
  })
})

test('deletes only copies left by an app that was forced to quit', async () => {
  const dir = home
  const gone = spawnSync(process.execPath, ['-e', '']).pid
  for (const name of [`pitter-import-${gone}-abc`, `pitter-import-${process.pid}-abc`, 'pitter-import-abc', 'other'])
    mkdirSync(join(dir, name))
  await sweepCopies(dir)
  expect(readdirSync(dir).sort()).toEqual(['other', `pitter-import-${process.pid}-abc`, 'pitter-import-abc'].sort())
})
