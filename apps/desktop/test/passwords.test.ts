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

// ── 양식 ──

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

test('칸의 모양으로 로그인, 가입, 비밀번호 바꾸기를 가린다', () => {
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
  // 페이지가 밝힌 것이 순서보다 먼저다.
  expect(
    shape([
      secret('n', { autocomplete: 'new-password' }),
      secret('o', { autocomplete: 'section-a current-password webauthn' }),
    ]),
  ).toEqual(['change', undefined, 'o', 'n', undefined])
  // 비밀번호 보기를 눌러 글자 칸이 된 것.
  expect(shape([field('user'), field('pw', { secret: true })])?.[0]).toBe('login')
})

test('아이디만 묻는 단계는 받고, 구독·검색·인증 번호·카드 칸은 로그인으로 보지 않는다', () => {
  expect(shape([field('email')], '계속')).toEqual(['username', 'email', undefined, undefined, undefined])
  expect(shape([field('email')], '뉴스레터 구독 계속')).toBeUndefined()
  expect(shape([field('email')], '문의 보내기')).toBeUndefined()
  expect(shape([field('siteSearch'), secret('pw')])?.[1]).toBeUndefined()
  expect(shape([secret('otp')])).toBeUndefined()
  expect(shape([secret('x', { autocomplete: 'cc-csc' })])).toBeUndefined()
})

test('페이지가 보낸 이상한 말은 버린다', () => {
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
    { say: '모름' },
  ])
    expect(readSays(bad)).toBeUndefined()
})

// ── 저장소 ──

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

test('비밀번호를 암호화해 두고, 다시 열면 그대로다', async () => {
  const v = await open()
  await Promise.all([
    v.add({ origin: A, username: ' me ', password: 'p1', note: '메모' }),
    v.add({ origin: A, username: 'you', password: 'p2' }),
    v.never('https://never.example', true),
  ])
  expect(readFileSync(join(dir, 'v')).includes('p1')).toBe(false)
  await expect(v.add({ origin: A, username: 'me', password: 'x' })).rejects.toMatchObject({ why: 'duplicate' })
  const again = await open()
  const { logins, never } = again.list()
  expect(logins.map((l) => l.username)).toEqual(['me', 'you'])
  expect(JSON.stringify(logins)).not.toMatch(/p1|메모/)
  expect(never).toEqual(['https://never.example'])
  await again.edit(logins[0]!.id, { username: 'me2', password: 'p3', note: '' })
  expect(again.find(logins[0]!.id)).toMatchObject({ username: 'me2', password: 'p3' })
  expect(again.find(logins[0]!.id)).not.toHaveProperty('note')
  await expect(again.edit(logins[0]!.id, { username: 'you' })).rejects.toMatchObject({ why: 'duplicate' })
  await again.removeAll()
  expect((await open()).list()).toEqual({ logins: [], never: [] })
})

test('적지 못하면 바뀐 것으로 치지 않고, 열지 못한 파일은 덮지 않는다', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const v = await open()
  await v.add({ origin: A, username: 'me', password: 'p' })
  const seal = vi.spyOn(cipher, 'seal').mockRejectedValueOnce(new Error('p'))
  await expect(v.removeAll()).rejects.toMatchObject({ why: 'unavailable', message: 'unavailable' })
  expect(v.list().logins).toHaveLength(1)
  seal.mockRestore()
  writeFileSync(join(dir, 'v'), '깨짐')
  const broken = await open()
  expect(broken.state).toBe('broken')
  await expect(broken.add({ origin: A, username: 'me', password: 'p' })).rejects.toMatchObject({ why: 'unavailable' })
  expect(readFileSync(join(dir, 'v'), 'utf8')).toBe('깨짐')
  broken.startOver()
  await broken.add({ origin: A, username: 'me', password: 'p' })
  expect(readdirSync(dir).some((f) => f.startsWith('v.broken-'))).toBe(true)
  broken.drop()
  expect(existsSync(join(dir, 'v'))).toBe(false)
  const off = await open(join(dir, 'w'), undefined)
  // 기본값이 들어가지 않게 따로 만든다.
  expect(off.state).toBe('ready')
  const none = new Vault(join(dir, 'x'), undefined)
  await none.ready()
  expect(none.state).toBe('off')
})

test('같은 출처가 먼저고, 같은 사이트의 같은 방식과 포트만 함께 보인다', async () => {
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

test('이미 있는 것은 묻지 않고, 바뀐 비밀번호는 바꿀지 묻는다', async () => {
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

test('가져올 때 있던 비밀번호를 덮지 않는다', async () => {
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

test('여러 관리자의 CSV를 읽는다', () => {
  expect(
    parseCsv('\uFEFFname,url,username,password,note\r\nA,https://a.example,me,"p,""q""\nr",\r\n\r\nB,b,c,"x"y,z\n'),
  ).toEqual({ rows: [{ url: 'https://a.example', username: 'me', password: 'p,"q"\nr', note: '' }], invalid: 1 })
  // Proton Pass: 이메일만 있고 주소가 여러 개다.
  expect(
    parseCsv('name,url,email,username,password\nx,"mailto:a@b.c,https://a.example/x,y, https://b.example",m@x.y,,p')
      .rows[0],
  ).toMatchObject({ url: 'https://a.example/x,y', username: 'm@x.y' })
  // 어느 사이트인지 알 수 없으면 주소를 비운다.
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

// ── 통했는지 ──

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

test('옮겨 간 곳에 같은 양식이 없으면 통한 것이고, 다시 보이거나 오류면 아니다', () => {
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

test('옮기지 않는 페이지는 양식이 사라지면 통한 것이고, 남아 있으면 아니다', () => {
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

test('보냈다고 알리지 못해도 페이지가 옮기면 보고, 주소 줄로 떠나면 보지 않는다. 앞 단계의 아이디를 쓴다', () => {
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

test('다른 기기의 localhost에는 이 컴퓨터의 localhost 비밀번호를 쓰지 않는다', () => {
  expect(isElsewhere(true, 'http://localhost:3000')).toBe(true)
  expect(isElsewhere(true, 'http://127.0.0.1:3000')).toBe(true)
  expect(isElsewhere(false, 'http://localhost:3000')).toBe(false)
  // 로그인하러 옮겨 간 바깥 사이트는 같은 사이트다.
  expect(isElsewhere(true, 'https://accounts.example.com')).toBe(false)
})
