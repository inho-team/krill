import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { run } from '../src/run.js'
import { acted, netError, rig, view } from './helpers.js'

let temp: string
let shots: string
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'krill-shot-test-'))
  shots = join(temp, 'krill-shots')
  vi.stubEnv('TMPDIR', temp)
  return () => vi.unstubAllEnvs()
})

type Opts = Parameters<typeof rig>[0]
const go = async (line: string, opts: Opts = {}) => {
  const r = rig({ me: 's1', ...opts })
  const argv = [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!)
  const code = await run(['computer', ...argv], r.io)
  return { ...r, code }
}
const on = { me: 's1', app: 'Numbers' }
const A = '--app Numbers'

test.each<[string, string, object]>([
  ['apps --host mini', 'apps', { me: 's1', host: 'mini' }],
  [`use ${A} --reason "표 정리"`, 'use', { ...on, reason: '표 정리', timeoutMs: 50_000 }],
  [`open ${A}`, 'open', on],
  [`windows ${A}`, 'windows', on],
  [`read ${A}`, 'read', { ...on, shot: false }],
  [
    `read ${A} --find 저장 --element 0 --window 7 --shot`,
    'read',
    { ...on, find: '저장', element: 0, window: 7, shot: true },
  ],
  [`wait ${A} --text 저장 --timeout 5`, 'wait', { ...on, until: { kind: 'text', value: '저장' }, timeoutMs: 5000 }],
  [`wait ${A} --title 표`, 'wait', { ...on, until: { kind: 'title', value: '표' }, timeoutMs: 30_000 }],
  [`wait ${A} --enabled 저장`, 'wait', { ...on, until: { kind: 'enabled', value: '저장' }, timeoutMs: 30_000 }],
])('%s', async (line, path, body) => {
  const r = await go(line, { now: () => 0 })
  expect(r.code, r.err()).toBe(0)
  expect(r.calls).toMatchObject([
    { method: 'POST', url: expect.stringMatching(new RegExp(`/cli/v1/computer/${path}$`)) },
  ])
  expect(r.calls[0]!.body).toEqual(body)
})

test.each<[string, object]>([
  ['click --element 3', { kind: 'click', element: 3 }],
  ['click --at 10,20.5 --button right', { kind: 'click', at: { x: 10, y: 20.5 }, button: 'right' }],
  ['click --element 0 --count 2 --with Shift', { kind: 'click', element: 0, count: 2, with: 'Shift' }],
  ['action --element 3 --name AXShowMenu', { kind: 'action', element: 3, name: 'AXShowMenu' }],
  ['set --element 3', { kind: 'set', element: 3, text: '글\n' }],
  ['type', { kind: 'type', text: '글\n' }],
  ['type --element 2', { kind: 'type', element: 2, text: '글\n' }],
  ['paste', { kind: 'paste', text: '글\n' }],
  ['key --key CmdOrCtrl+A', { kind: 'key', key: 'CmdOrCtrl+A' }],
  ['scroll --element 4 --to down', { kind: 'scroll', element: 4, to: 'down' }],
  ['scroll --at 1,2 --to up --pages 0.5', { kind: 'scroll', at: { x: 1, y: 2 }, to: 'up', pages: 0.5 }],
  ['drag --from 1 --to 2', { kind: 'drag', from: 1, to: 2 }],
  ['drag --from-at 1,2 --to-at 3,4', { kind: 'drag', fromAt: { x: 1, y: 2 }, toAt: { x: 3, y: 4 } }],
])('동작: %s', async (line, action) => {
  // 명령이 붙인 끝 줄바꿈 하나만 뺀다.
  const r = await go(`${line} ${A} --window 7`, { stdin: '글\n\n' })
  expect(r.code, r.err()).toBe(0)
  expect(r.calls.map((c) => c.body)).toEqual([{ ...on, window: 7, action }])
  expect(r.out()).toContain('확인됨')
  expect(r.out()).toContain('1 button 저장')
})

test.each([
  'nope',
  'use --app Numbers',
  'use --reason x',
  'read',
  `wait ${A}`,
  `wait ${A} --text a --title b`,
  `wait ${A} --text a --timeout 999`,
  `click ${A}`,
  `click ${A} --element 1 --at 1,2`,
  `click ${A} --element -1`,
  `click ${A} --at 10`,
  `click ${A} --at 10,`,
  `click ${A} --element 1 --button left`,
  `click ${A} --element 1 --count 1`,
  `action ${A} --element 1`,
  `set ${A}`,
  `key ${A}`,
  `scroll ${A} --element 1`,
  `scroll ${A} --element 1 --to sideways`,
  `scroll ${A} --element 1 --to down --pages 0`,
  `drag ${A} --from 1 --to-at 1,2`,
  `drag ${A} --from 1`,
  `click ${A} --element 1 --front`,
  `click ${A} --element 1 --reason x`,
  `type ${A} 글`,
])('사용법 오류는 보내지 않는다: %s', async (line) => {
  const r = await go(line, { stdin: '글' })
  expect(r.code, r.out()).toBe(2)
  expect(r.calls).toEqual([])
})

test('세션을 모르거나 글이 비면 보내지 않는다', async () => {
  const r = await go('apps', { me: undefined as never })
  expect(r.code).toBe(1)
  expect(r.err()).toContain('채팅')
  for (const stdin of ['', '\n']) {
    const e = await go(`type ${A}`, { stdin })
    expect(e.code).toBe(1)
    expect(e.calls).toEqual([])
  }
  // 빈칸은 글이다.
  expect((await go(`type ${A}`, { stdin: ' ' })).code).toBe(0)
})

const at = { hostId: 'h1', host: 'mac', app: { id: 'com.apple.Numbers', name: 'Numbers' } }
test('허용을 100초까지 이어 기다리고, 답이 없으면 3으로 끝난다', async () => {
  let now = 0
  const waiting = () => {
    now += 50_000
    return { ...at, running: true, state: 'waiting' }
  }
  const r = await go(`use ${A} --reason 표`, { now: () => now, replies: [waiting, waiting, waiting] })
  expect(r.code).toBe(3)
  expect(r.calls.map((c) => (c.body as { timeoutMs: number }).timeoutMs)).toEqual([50_000, 50_000])
  expect(r.err()).toContain('같은 명령')

  now = 0
  const ok = await go(`use ${A} --reason 표`, {
    now: () => now,
    replies: [waiting, () => ({ ...at, running: false, state: 'allowed' })],
  })
  expect(ok.code).toBe(0)
  expect(ok.out()).toContain('pitter computer open')
})

test('--front는 이유를 보내고, 답을 기다리다 같은 동작을 이어 부탁한다', async () => {
  let now = 0
  const waiting = () => ((now += 50_000), { state: 'waiting', ...at })
  const r = await go(`click ${A} --element 1 --front --reason "메뉴 열기"`, {
    now: () => now,
    replies: [waiting, () => ({ ...acted, front: true })],
  })
  expect(r.code).toBe(0)
  const body = { ...on, action: { kind: 'click', element: 1 }, front: { reason: '메뉴 열기', timeoutMs: 50_000 } }
  expect(r.calls.map((c) => c.body)).toEqual([body, body])
  now = 0
  const late = await go(`click ${A} --element 1 --front --reason x`, { now: () => now, replies: [waiting, waiting] })
  expect(late.code).toBe(3)
})

test('결과를 셋으로 나눠 말하고, 확인하지 못한 것을 성공으로 적지 않는다', async () => {
  const unsure = await go(`click ${A} --element 1`, { reply: { ...acted, verified: false, why: 'no_value' } })
  expect(unsure.code).toBe(0)
  expect(unsure.out()).toContain('보냈지만 됐는지 확인하지 못했다')
  expect(unsure.out()).toContain('no_value')
  expect(unsure.out()).not.toContain('확인됨')

  const front = await go(`click ${A} --element 1`, { reply: { ...acted, front: true } })
  expect(front.out()).toContain('화면 앞으로 나왔다')

  const no = await go(`click ${A} --element 1`, {
    reply: { code: 'forbidden', message: '사용자가 거절했다.' },
    status: 403,
  })
  expect(no.code).toBe(1)
  expect(no.err()).toBe('사용자가 거절했다.\n')
  expect(no.out()).toBe('')

  const lost = await go(`click ${A} --element 1`, { fail: netError('ECONNRESET') })
  expect(lost.code).toBe(1)
  expect(lost.err()).toContain('다시 보내지 말고 pitter computer read')
})

test('기다리던 것이 나타나지 않으면 1, 나눠 묻는 동안 나타나면 0', async () => {
  let now = 0
  const none = () => ((now += 50_000), { found: false })
  const r = await go(`wait ${A} --text 저장 --timeout 60`, { now: () => now, replies: [none, none] })
  expect(r.code).toBe(1)
  expect(r.calls.map((c) => (c.body as { timeoutMs: number }).timeoutMs)).toEqual([50_000, 10_000])
  expect(r.err()).toContain('나타나지 않았다')
})

test('목록과 화면 글: 막힌 앱, 창, 잘림', async () => {
  expect((await go('apps')).out()).toBe(
    'Numbers  com.apple.Numbers  pid:10\nTerminal  com.apple.Terminal  pid:12  (조작할 수 없음)\n',
  )
  expect((await go(`windows ${A}`)).out()).toBe('7  12월 표  800x600  (주 창)\n')
  const long = await go(`read ${A}`, {
    reply: {
      ...view,
      tree: '1 button \u001b[31m빨강',
      total: 90,
      shown: 1,
      cut: true,
      partial: true,
      shotFailed: 'blank',
    },
  })
  expect(long.out()).toContain('창 7 "12월 표" 800x600')
  expect(long.out()).not.toContain('\u001b')
  expect(long.out()).toContain('--find')
  expect(long.out()).toContain('다 읽지 못했다')
  expect(long.out()).toContain('캡처를 찍지 못했다')
})

const shot = { jpeg: Buffer.from('그림').toString('base64'), width: 1600, height: 1200, scale: 2 }
test('캡처는 나만 읽는 파일로 두고 배율을 알린다. --json에도 경로만 넣는다', async () => {
  for (const more of ['', ' --json']) {
    const r = await go(`read ${A} --shot${more}`, { reply: { ...view, shot } })
    expect(r.code).toBe(0)
    const file = join(
      shots,
      readdirSync(shots).find((f) => r.out().includes(f))!,
    )
    expect(readFileSync(file, 'utf8')).toBe('그림')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(r.out()).not.toContain(shot.jpeg)
    if (!more) expect(r.out()).toContain('캡처 좌표를 2로 나눈')
    else expect(JSON.parse(r.out())).toMatchObject({ shot: { path: file, scale: 2 } })
  }
})

test('한 시간 지난 캡처만 다음 실행 때 지운다', async () => {
  mkdirSync(shots)
  const make = (name: string, minutes: number) => {
    const f = join(shots, name)
    writeFileSync(f, 'x')
    const t = Date.now() / 1000 - minutes * 60
    utimesSync(f, t, t)
    return f
  }
  const [old, fresh, other] = [make('a.jpg', 61), make('b.jpg', 10), make('../mine.jpg', 999)]
  await go('apps')
  expect([old, fresh, other].map((f) => existsSync(f))).toEqual([false, true, true])
})
