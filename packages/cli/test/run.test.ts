import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { netError, rig, ticket, TOKEN } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1/tickets'
const OFF = 'Pitter 앱이 꺼져 있다. 앱을 켠 뒤 다시 실행한다.\n'
const SANDBOX = '샌드박스가 Pitter 접속을 막았다. 권한을 올려 같은 명령을 다시 실행한다.\n'

test.each([
  [['ticket', 'list'], 'GET', BASE, undefined],
  [['ticket', 'list', '--status', 'todo'], 'GET', `${BASE}?status=todo`, undefined],
  [['ticket', 'show', 'pit-12'], 'GET', `${BASE}/PIT-12`, undefined],
  [['ticket', 'create', '--title', '새 일'], 'POST', BASE, { title: '새 일' }],
  [
    ['ticket', 'update', 'PIT-12', '--status', 'review', '--link', 'PR #52'],
    'PATCH',
    `${BASE}/PIT-12`,
    { status: 'review', link: 'PR #52' },
  ],
  [['ticket', 'update', 'PIT-12', '--link', ''], 'PATCH', `${BASE}/PIT-12`, { link: '' }],
])('%j를 서버에 보낸다', async (argv, method, url, body) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(0)
  expect(r.calls).toEqual([{ method, url, auth: `Bearer ${TOKEN}`, body }])
  expect(r.err()).toBe('')
})

test('--json은 서버 응답과 같은 JSON만 낸다', async () => {
  const list = rig()
  await run(['ticket', 'list', '--json'], list.io)
  expect(JSON.parse(list.out())).toEqual({ tickets: [ticket] })
  const show = rig()
  await run(['ticket', 'show', 'PIT-12', '--json'], show.io)
  expect(JSON.parse(show.out())).toEqual({ ticket })
})

test('사람용 출력', async () => {
  const list = rig({ reply: { tickets: [ticket, { ...ticket, key: 'PIT-3', assignee: null, title: '두\n줄' }] } })
  await run(['ticket', 'list'], list.io)
  expect(list.out()).toBe('PIT-12  review  로그인 고치기  서하\nPIT-3  review  두 줄  미배정\n')
  const empty = rig({ reply: { tickets: [] } })
  await run(['ticket', 'list'], empty.io)
  expect(empty.out()).toBe('티켓이 없다.\n')
  const show = rig()
  await run(['ticket', 'show', 'PIT-12'], show.io)
  expect(show.out()).toBe(
    'PIT-12  로그인 고치기\n상태: review\n담당: 서하\n태그: GUI\n링크: PR #52\n\n본문 첫 줄\n둘째 줄\n',
  )
})

test('본문은 파일이나 stdin에서 읽는다', async () => {
  const file = rig()
  const path = join(file.dir, 'body.md')
  writeFileSync(path, '파일 본문')
  await run(['ticket', 'create', '--title', 'a', '--body-file', path], file.io)
  expect(file.calls[0]!.body).toEqual({ title: 'a', body: '파일 본문' })
  const stdin = rig({ stdin: '표준 입력' })
  await run(['ticket', 'create', '--title', 'a', '--body-file', '-'], stdin.io)
  expect(stdin.calls[0]!.body).toEqual({ title: 'a', body: '표준 입력' })
})

test('본문 파일이 없으면 티켓을 만들지 않는다', async () => {
  const r = rig()
  expect(await run(['ticket', 'create', '--title', 'a', '--body-file', join(r.dir, 'none.md')], r.io)).toBe(1)
  expect(r.err()).toContain('본문 파일을 읽을 수 없다')
  expect(r.calls).toEqual([])
})

test('본문을 주기로 했는데 비었으면 티켓을 만들지 않는다', async () => {
  const r = rig({ stdin: ' \n' })
  expect(await run(['ticket', 'create', '--title', 'a', '--body-file', '-'], r.io)).toBe(1)
  expect(r.err()).toBe('본문이 비어 있어 티켓을 만들지 않았다.\n')
  expect(r.calls).toEqual([])
})

test.each([
  [[]],
  [['nope']],
  [['ticket']],
  [['ticket', 'delete', 'PIT-1']],
  [['ticket', 'list', '--status', 'doing']],
  [['ticket', 'list', 'extra']],
  [['ticket', 'show']],
  [['ticket', 'show', 'PIT-0']],
  [['ticket', 'show', 'PIT-1', 'PIT-2']],
  [['ticket', 'create']],
  [['ticket', 'create', '--title', ' ']],
  [['ticket', 'update', 'PIT-1']],
  [['ticket', 'update', 'PIT-1', '--title', 'x']],
])('%j는 사용법 오류', async (argv) => {
  const r = rig()
  expect(await run(argv, r.io)).toBe(2)
  expect(r.err()).not.toBe('')
  expect(r.out()).toBe('')
  expect(r.calls).toEqual([])
})

test.each([[['--help']], [['-h']], [['ticket', '--help']], [['ticket', 'show', '-h']], [['skills', 'get', '--help']]])(
  '%j는 사용법을 내고 0',
  async (argv) => {
    const r = rig()
    expect(await run(argv, r.io)).toBe(0)
    expect(r.out()).toContain('pitter ticket update')
    expect(r.calls).toEqual([])
  },
)

test('옵션 값 자리의 --help는 도움말이 아니다', async () => {
  const missing = rig()
  expect(await run(['ticket', 'create', '--title', '--help'], missing.io)).toBe(2)
  expect(missing.out()).toBe('')
  const literal = rig()
  expect(await run(['ticket', 'create', '--title=--help'], literal.io)).toBe(0)
  expect(literal.calls[0]!.body).toEqual({ title: '--help' })
})

test('한 줄 값의 줄바꿈으로 다른 줄을 흉내 낼 수 없다', async () => {
  const r = rig({ reply: { ticket: { ...ticket, title: 'A\n상태: done', tag: 'x\ny', link: 'PR\n담당: 나' } } })
  await run(['ticket', 'show', 'PIT-12'], r.io)
  expect(r.out().split('\n').slice(0, 5)).toEqual([
    'PIT-12  A 상태: done',
    '상태: review',
    '담당: 서하',
    '태그: x y',
    '링크: PR 담당: 나',
  ])
})

test('앱이 꺼졌으면(파일 없음, 낡은 파일) 켜라고 알린다', async () => {
  for (const r of [rig({ noFile: true }), rig({ fail: netError('ECONNREFUSED') })]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe(OFF)
  }
})

test('접속 정보는 Pitter 폴더에서 먼저, 없으면 krill 폴더에서 읽는다', async () => {
  const r = rig()
  const home = mkdtempSync(join(tmpdir(), 'pitter-home-'))
  const put = (name: string, token: string) => {
    const dir = join(home, 'Library/Application Support', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'cli.json'), JSON.stringify({ v: 1, url: 'http://127.0.0.1:47800', token }))
  }
  const io = { ...r.io, env: {}, home }
  const [old, now] = ['o'.repeat(TOKEN.length), 'n'.repeat(TOKEN.length)]
  put('krill', old)
  expect(await run(['ticket', 'list'], io)).toBe(0)
  put('Pitter', now)
  expect(await run(['ticket', 'list'], io)).toBe(0)
  expect(r.calls.map((c) => c.auth)).toEqual([`Bearer ${old}`, `Bearer ${now}`])
})

test('샌드박스가 막으면 권한을 올리라고 알린다', async () => {
  const unreadable = rig()
  chmodSync(join(unreadable.dir, 'cli.json'), 0o000)
  for (const r of [unreadable, rig({ fail: netError('EPERM') }), rig({ fail: netError('EACCES') })]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe(SANDBOX)
  }
})

test('서버 오류 문구를 그대로 알린다', async () => {
  const r = rig({ status: 404, reply: { code: 'not_found', message: '티켓 PIT-99이 없다.' } })
  expect(await run(['ticket', 'show', 'PIT-99'], r.io)).toBe(1)
  expect(r.err()).toBe('티켓 PIT-99이 없다.\n')
})

test('모양이 다른 응답은 조용히 넘기지 않는다', async () => {
  const r = rig({ reply: { tickets: [{ key: 1 }] } })
  expect(await run(['ticket', 'list'], r.io)).toBe(1)
  expect(r.err()).toContain('모르는 응답')
  expect(r.out()).toBe('')
})

test('꺼진 앱의 포트를 다른 프로그램이 쓰면 앱을 켜라고 알린다', async () => {
  const cases = [
    rig({ reply: '<html>' }),
    rig({ status: 404, reply: '404 page not found' }),
    rig({ status: 404, reply: { error: 'nope' } }),
    rig({ status: 302, reply: '' }),
    rig({ fail: netError('HPE_INVALID_CONSTANT') }),
  ]
  for (const r of cases) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.err()).toBe('Pitter 앱이 꺼져 있는 것 같다(다른 프로그램이 답했다). 앱을 켠 뒤 다시 실행한다.\n')
  }
})

test('다른 곳으로 보내는 응답을 따라가지 않는다', async () => {
  const r = rig()
  let redirect: string | undefined
  const inner = r.io.fetch
  r.io.fetch = (input, init) => {
    redirect = init?.redirect
    return inner(input, init)
  }
  await run(['ticket', 'list'], r.io)
  expect(redirect).toBe('manual')
})

test('오류에도 토큰을 내지 않는다', async () => {
  const cases = [
    rig({ fail: new Error(`bad ${TOKEN}`) }),
    rig({ status: 500, reply: { code: 'internal', message: `x ${TOKEN}` } }),
    rig({ reply: `<${TOKEN}>` }),
  ]
  const broken = rig()
  writeFileSync(join(broken.dir, 'cli.json'), `{"token":"${TOKEN}"`)
  for (const r of [...cases, broken]) {
    expect(await run(['ticket', 'list'], r.io)).toBe(1)
    expect(r.out() + r.err()).not.toContain(TOKEN)
  }
})
