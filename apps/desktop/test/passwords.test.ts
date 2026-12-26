import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { parseCsv } from '../src/passwords/csv.js'
import { parseForm, type Field } from '../src/passwords/fields.js'
import { readSays, type Typed } from '../src/passwords/messages.js'
import { LoginTracker, type Worked } from '../src/passwords/tracker.js'
import { decideSave, isElsewhere, Vault } from '../src/passwords/vault.js'

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'pitter-passwords-'))))
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

// ── Forms ──

const field = (name: string, o: Partial<Field> = {}): Field => ({
  type: 'text',
  secret: false,
  name,
  id: '',
  autocomplete: '',
  placeholder: '',
  aria: '',
  label: '',
  value: '',
  visible: true,
  ...o,
})
const secret = (name: string, o: Partial<Field> = {}) => field(name, { type: 'password', ...o })
const shape = (fields: Field[], text = '') => {
  const p = parseForm(fields, text)
  return p && [p.kind, p.username?.name, p.password?.name, p.newPassword?.name, p.confirm?.name]
}

test('tells login, sign-up and password change apart by the shape of the fields', () => {
  expect(shape([field('q', { type: 'search' }), field('email'), secret('pw')])).toEqual([
    'login',
    'email',
    'pw',
    undefined,
    undefined,
  ])
  expect(shape([field('id'), secret('a', { value: 'x' }), secret('b', { value: 'x' })])).toEqual([
    'signup',
    'id',
    undefined,
    'a',
    'b',
  ])
  expect(shape([secret('old'), secret('new'), secret('again')])).toEqual(['change', undefined, 'old', 'new', 'again'])
  // What the page states comes before order.
  expect(
    shape([
      secret('n', { autocomplete: 'new-password' }),
      secret('o', { autocomplete: 'section-a current-password webauthn' }),
    ]),
  ).toEqual(['change', undefined, 'o', 'n', undefined])
  // A field that became text after pressing show password.
  expect(shape([field('user'), field('pw', { secret: true })])?.[0]).toBe('login')
})

test('accepts a username-only step, but not subscription, search, code or card fields', () => {
  expect(shape([field('email')], '계속')).toEqual(['username', 'email', undefined, undefined, undefined])
  expect(shape([field('email')], '뉴스레터 구독 계속')).toBeUndefined()
  expect(shape([field('email')], '문의 보내기')).toBeUndefined()
  expect(shape([field('siteSearch'), secret('pw')])?.[1]).toBeUndefined()
  expect(shape([secret('otp')])).toBeUndefined()
  expect(shape([secret('x', { autocomplete: 'cc-csc' })])).toBeUndefined()
})

test('discards odd messages from the page', () => {
  const typed = {
    form: 'f',
    kind: 'login',
    user: null,
    pass: 'pw',
    action: null,
    username: 'a',
    password: 'b',
    newPassword: '',
  }
  expect(readSays({ say: 'typed', typed })).toEqual({ say: 'typed', typed: { ...typed, newPassword: null } })
  for (const bad of [
    null,
    { say: 'typed' },
    { say: 'typed', typed: { ...typed, kind: 'x' } },
    { say: 'typed', typed: { ...typed, password: 'x'.repeat(1001) } },
    { say: 'typed', typed: { ...typed, password: 3 } },
    { say: 'focus', focus: { field: 'a', viewport: 1, box: { x: NaN, y: 0, width: 1, height: 1 } } },
    { say: 'forms', forms: [{}] },
    { say: 'unknown' },
  ])
    expect(readSays(bad)).toBeUndefined()
})

// ── Store ──

const cipher = {
  seal: async (t: string) => Buffer.from(t).map((b) => b ^ 1) as Buffer,
  open: async (d: Buffer) => Buffer.from(d.map((b) => b ^ 1)).toString(),
}
const open = async (file = join(dir, 'v'), c: typeof cipher | undefined = cipher) => {
  const v = new Vault(file, c)
  await v.ready()
  return v
}
const A = 'https://app.example.com'

test('keeps passwords encrypted, and they are the same when opened again', async () => {
  const v = await open()
  await Promise.all([
    v.add({ origin: A, username: ' me ', password: 'p1', note: 'memo' }),
    v.add({ origin: A, username: 'you', password: 'p2' }),
    v.never('https://never.example', true),
  ])
  expect(readFileSync(join(dir, 'v')).includes('p1')).toBe(false)
  await expect(v.add({ origin: A, username: 'me', password: 'x' })).rejects.toMatchObject({ why: 'duplicate' })
  const again = await open()
  const { logins, never } = again.list()
  expect(logins.map((l) => l.username)).toEqual(['me', 'you'])
  expect(JSON.stringify(logins)).not.toMatch(/p1|memo/)
  expect(never).toEqual(['https://never.example'])
  await again.edit(logins[0]!.id, { username: 'me2', password: 'p3', note: '' })
  expect(again.find(logins[0]!.id)).toMatchObject({ username: 'me2', password: 'p3' })
  expect(again.find(logins[0]!.id)).not.toHaveProperty('note')
  await expect(again.edit(logins[0]!.id, { username: 'you' })).rejects.toMatchObject({ why: 'duplicate' })
  await again.removeAll()
  expect((await open()).list()).toEqual({ logins: [], never: [] })
})

test('does not count as changed if it cannot be written, and does not overwrite an unreadable file', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const v = await open()
  await v.add({ origin: A, username: 'me', password: 'p' })
  const seal = vi.spyOn(cipher, 'seal').mockRejectedValueOnce(new Error('p'))
  await expect(v.removeAll()).rejects.toMatchObject({ why: 'unavailable', message: 'unavailable' })
  expect(v.list().logins).toHaveLength(1)
  seal.mockRestore()
  writeFileSync(join(dir, 'v'), 'broken')
  const broken = await open()
  expect(broken.state).toBe('broken')
  await expect(broken.add({ origin: A, username: 'me', password: 'p' })).rejects.toMatchObject({ why: 'unavailable' })
  expect(readFileSync(join(dir, 'v'), 'utf8')).toBe('broken')
  broken.startOver()
  await broken.add({ origin: A, username: 'me', password: 'p' })
  expect(readdirSync(dir).some((f) => f.startsWith('v.broken-'))).toBe(true)
  broken.drop()
  expect(existsSync(join(dir, 'v'))).toBe(false)
  const off = await open(join(dir, 'w'), undefined)
  // Made separately so the defaults are not used.
  expect(off.state).toBe('ready')
  const none = new Vault(join(dir, 'x'), undefined)
  await none.ready()
  expect(none.state).toBe('off')
})

test('the same origin comes first, and only the same scheme and port of the same site show with it', async () => {
  const v = await open()
  for (const [origin, username] of [
    [A, 'a'],
    ['https://www.example.com', 'b'],
    ['http://app.example.com', 'c'],
    ['https://app.example.com:8443', 'd'],
    ['https://x.github.io', 'e'],
    ['http://localhost:3000', 'f'],
  ] as const)
    await v.add({ origin, username, password: 'p' })
  const names = (o: string) => {
    const m = v.match(o)
    return [m.exact.map((e) => e.username), m.near.map((e) => e.username)]
  }
  expect(names(A)).toEqual([['a'], ['b']])
  expect(names('https://y.github.io')).toEqual([[], []])
  expect(names('http://localhost:3000')).toEqual([['f'], []])
  expect(names('null')).toEqual([[], []])
})

test('does not ask about existing logins, and offers to replace a changed password', async () => {
  const v = await open()
  await v.add({ origin: A, username: 'me', password: 'p' })
  const saved = v.match(A).exact
  const id = saved[0]!.id
  const ask = (username: string, password: string, kind: 'login' | 'change' = 'login') =>
    decideSave(saved, { username, password, kind })
  expect(ask('me', 'p')).toEqual({ to: 'none', used: id })
  expect(ask('me', 'q')).toEqual({ to: 'update', id, username: 'me' })
  expect(ask('you', 'p')).toEqual({ to: 'save', username: 'you' })
  expect(ask('', 'p')).toEqual({ to: 'none', used: id })
  expect(ask('', 'q', 'change')).toEqual({ to: 'update', id, username: 'me' })
  expect(ask('', 'q')).toEqual({ to: 'save', username: '' })
})

test('importing does not overwrite existing passwords', async () => {
  const v = await open()
  await v.add({ origin: A, username: 'me', password: 'p' })
  const row = { username: 'me', password: 'p' }
  expect(
    await v.merge([
      { url: `${A}/login?x`, ...row },
      { url: A, ...row, password: 'other' },
      { url: 'https://new.example/a', ...row, createdAt: 5 },
      { url: 'https://new.example/b', ...row },
      { url: 'android://x', ...row },
      { url: A, username: 'z', password: '' },
    ]),
  ).toEqual({ imported: 1, duplicates: 2, conflicts: 1, invalid: 2 })
  expect(v.match('https://new.example').exact[0]).toMatchObject({ createdAt: 5 })
  expect(v.match(A).exact[0]!.password).toBe('p')
})

test('reads CSV from several managers', () => {
  expect(
    parseCsv('\uFEFFname,url,username,password,note\r\nA,https://a.example,me,"p,""q""\nr",\r\n\r\nB,b,c,"x"y,z\n'),
  ).toEqual({ rows: [{ url: 'https://a.example', username: 'me', password: 'p,"q"\nr', note: '' }], invalid: 1 })
  // Proton Pass: only an email, and several addresses.
  expect(
    parseCsv('name,url,email,username,password\nx,"mailto:a@b.c,https://a.example/x,y, https://b.example",m@x.y,,p')
      .rows[0],
  ).toMatchObject({ url: 'https://a.example/x,y', username: 'm@x.y' })
  // If it is unclear which site it is, the address is left empty.
  expect(parseCsv('url,username,password\n"https://a.example,evil@b.example",u,p').rows[0]!.url).toBe('')
  const fail = (text: string) => {
    try {
      parseCsv(text)
    } catch (e) {
      return (e as { why: string }).why
    }
  }
  expect(fail('a,b\n1,2')).toBe('csv_columns')
  expect(fail('url,username,password\n"a,b')).toBe('csv_broken')
  expect(fail(`url,username,password\n${'a,b,c\n'.repeat(3001)}`)).toBe('csv_rows')
  expect(fail('x'.repeat(1024 * 1024 + 1))).toBe('csv_large')
})

// ── Whether it worked ──

const typed = (o: Partial<Typed> = {}): Typed => ({
  form: 'f1',
  kind: 'login',
  user: 'id',
  pass: 'pw',
  action: 'https://a.example/in',
  username: 'me',
  password: 'p',
  newPassword: null,
  ...o,
})
const track = () => {
  vi.useFakeTimers()
  const got: Worked[] = []
  return { got, t: new LoginTracker((w) => got.push(w)) }
}

test('it worked if the next page lacks the same form, but not if it reappears or there is an error', () => {
  const { got, t } = track()
  const go = (status = 200) => {
    t.submit(A, typed())
    t.leave(true)
    t.arrive(status)
    t.ready()
  }
  go()
  expect(t.waiting).toBe(true)
  t.see([{ form: 'f9', kind: 'login', user: 'id', pass: 'pw', action: null }])
  vi.advanceTimersByTime(10_000)
  expect(got).toHaveLength(0)
  go(401)
  vi.advanceTimersByTime(10_000)
  expect(got).toHaveLength(0)
  go()
  vi.advanceTimersByTime(3000)
  expect(got).toMatchObject([{ origin: A, username: 'me' }])
})

test('on a page that does not navigate, it worked if the form disappears and not if it stays', () => {
  const { got, t } = track()
  t.submit(A, typed())
  vi.advanceTimersByTime(1000)
  t.gone('f1')
  expect(got).toHaveLength(1)
  t.submit(A, typed())
  vi.advanceTimersByTime(7000)
  t.gone('f1')
  expect(got).toHaveLength(1)
})

test('watches page navigation without a submit event but not the address bar, using the earlier username', () => {
  const { got, t } = track()
  t.type(A, typed())
  t.leave(false)
  t.ready()
  vi.advanceTimersByTime(5000)
  expect(got).toHaveLength(0)
  t.submit('https://id.example.com', typed({ kind: 'username', username: 'first', password: null }))
  t.leave(true)
  t.ready()
  t.type(A, typed({ username: null }))
  t.leave(true)
  t.ready()
  vi.advanceTimersByTime(5000)
  expect(got).toMatchObject([{ username: 'first' }])
})

test('does not use passwords of the localhost here for the localhost of another device', () => {
  expect(isElsewhere(true, 'http://localhost:3000')).toBe(true)
  expect(isElsewhere(true, 'http://127.0.0.1:3000')).toBe(true)
  expect(isElsewhere(false, 'http://localhost:3000')).toBe(false)
  // An outside site it navigated to for login is the same site.
  expect(isElsewhere(true, 'https://accounts.example.com')).toBe(false)
})
