import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, space } from './helpers.js'

type Act = { page?: string; open?: string; close?: string; action?: Record<string, unknown> }
/** 스크립트를 돌린다. act는 동작마다 서버가 할 답. 오류면 { code, message }를 던진다. */
async function script(code: string, act: (a: Act) => unknown = () => ({})) {
  const r = rig({ stdin: code })
  const base = r.io.fetch
  const acts: Act[] = []
  r.io.fetch = async (input, init) => {
    if (!String(input).endsWith('/actions')) return base(input, init)
    const a = JSON.parse(String(init!.body)) as Act
    acts.push(a)
    try {
      const receipt = await act(a)
      return Response.json({ ...(a.open ? { page: 'p1' } : {}), receipt, space })
    } catch (e) {
      return Response.json(e, { status: 409 })
    }
  }
  const exit = await run(['browser', 'run', space.id, '--file', '-'], r.io)
  return { exit, acts, out: r.out(), err: r.err(), dir: r.dir, calls: r.calls }
}
const STATUS = '[sp_abc-1 "요금제 조사" agent: p1 "요금제", p2 "결제" (p1에서 열림)]\n'

test('공간을 만들고, 보고, 끝낸다', async () => {
  const c = rig({ me: 's1' })
  expect(await run(['browser', 'create', '--name', '요금제 조사', '--ticket', 'KRL-12'], c.io)).toBe(0)
  expect(c.calls[0]).toMatchObject({ method: 'POST', body: { name: '요금제 조사', ticket: 'KRL-12', me: 's1' } })
  expect(c.out()).toBe('만듦: sp_abc-1 "요금제 조사"\n')
  const l = rig({ me: 's1' })
  expect(await run(['browser', 'list'], l.io)).toBe(0)
  expect(l.calls[0]!.url).toMatch(/\/browser\/spaces\?me=s1$/)
  expect(l.out()).toBe(STATUS)
  const f = rig()
  expect(await run(['browser', 'finish', 'sp_abc-1'], f.io)).toBe(0)
  expect(f.calls[0]!.url).toMatch(/\/browser\/spaces\/sp_abc-1\/finish$/)
  expect(f.out()).toBe('끝냄: sp_abc-1\n')
})

test('누구의 공간을 찾을지 모르면 이유를 알린다', async () => {
  const r = rig()
  expect(await run(['browser', 'list'], r.io)).toBe(1)
  expect(r.err()).toContain('--ticket')
  expect(r.calls).toEqual([])
})

const waiting = { ...space, state: 'waiting', pages: [{ page: 'p1', url: '', title: '' }] }

test.each([
  [['login', 'sp_abc-1', 'example.com'], '/login', { site: 'example.com' }],
  [['handoff', 'sp_abc-1', '--reason', '로그인이 필요함'], '/handoff', { reason: '로그인이 필요함' }],
])('부탁한 뒤에는 3으로 끝나고 기다리는 방법을 알린다: %j', async (argv, path, body) => {
  const r = rig({ reply: { space: waiting } })
  expect(await run(['browser', ...argv], r.io)).toBe(3)
  expect(r.calls[0]).toMatchObject({ method: 'POST', body })
  expect(r.calls[0]!.url).toMatch(new RegExp(`/browser/spaces/sp_abc-1${path}$`))
  expect(r.out()).toBe('[sp_abc-1 "요금제 조사" 사용자의 답을 기다림: p1]\n')
  expect(r.err()).toContain('pitter browser wait sp_abc-1')
})

test('만들면서 로그인을 부탁할 수 있다', async () => {
  const r = rig({ reply: { space: waiting } })
  expect(await run(['browser', 'create', '--name', 'a', '--login', 'example.com'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ name: 'a', login: 'example.com' })
  expect(r.out()).toBe('만듦: sp_abc-1 "요금제 조사"\n')
  expect(r.err()).toContain('pitter browser wait sp_abc-1')
})

test.each([
  [{ space, answer: { kind: 'handoff' } }, 0, '돌려받았다'],
  [{ space, answer: { kind: 'login', site: 'example.com', empty: false } }, 0, 'example.com 로그인을 쓸 수 있다'],
  [{ space, answer: { kind: 'login', site: 'example.com', empty: true } }, 0, '로그인해 둔 적이 없다'],
  [{ space, answer: { kind: 'permission' } }, 0, '권한을 허용했다'],
  [{ space }, 0, ''],
  [{ space: waiting }, 3, '아직 사용자의 답을'],
  [{ space: { ...waiting, state: 'user' } }, 3, '아직 사용자가 조작'],
])('wait의 결과를 종료 코드와 글로 알린다: %#', async (reply, exit, text) => {
  const r = rig({ reply })
  expect(await run(['browser', 'wait', 'sp_abc-1'], r.io)).toBe(exit)
  expect(r.calls[0]!.url).toMatch(/\/browser\/spaces\/sp_abc-1\/wait\?timeout=90$/)
  expect(r.out() + r.err()).toContain(text)
})

test('거절하면 이유와 함께 1로 끝난다', async () => {
  const r = rig({ reply: { code: 'denied', message: '사용자가 거절했다.' }, status: 409 })
  expect(await run(['browser', 'wait', 'sp_abc-1', '--timeout', '5'], r.io)).toBe(1)
  expect(r.err()).toBe('사용자가 거절했다.\n')
})

test.each([
  ['wait', 'sp_abc-1', '--timeout', '281'],
  ['wait', 'sp_abc-1', '--timeout', 'x'],
  ['handoff', 'sp_abc-1'],
  ['login', 'sp_abc-1'],
])('잘못된 부탁은 서버를 부르지 않는다: %s %s %s', async (...argv) => {
  const r = rig()
  expect(await run(['browser', ...argv], r.io)).toBe(2)
  expect(r.calls).toEqual([])
})

test('페이지를 남기고 끝낼 수 있다', async () => {
  const r = rig()
  expect(await run(['browser', 'finish', 'sp_abc-1', '--keep'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ keep: true })
  expect(r.out()).toContain('사용자에게 남김')
})

test('제어권이 없으면 어느 명령이든 3이다', async () => {
  const r = rig({
    reply: { code: 'user_in_control', message: '사용자가 조작하고 있다.' },
    status: 409,
    stdin: 'await 1',
  })
  expect(await run(['browser', 'run', 'sp_abc-1'], r.io)).toBe(3)
  expect(r.err()).toContain('사용자가 조작하고 있다.')
})

test('실행 중에 사용자가 가져가면 3으로 끝나고 어디까지 했는지 알린다', async () => {
  let n = 0
  const r = await script(
    `const p = space.page('p1')\nawait p.click('@1')\nawait p.fill('@2', 'a')\nawait p.click('@3')`,
    () => {
      if (++n === 3) throw { code: 'user_in_control', message: '사용자가 조작하고 있다.' }
      return {}
    },
  )
  expect(r.exit).toBe(3)
  expect(r.err).toContain('끝난 동작 2개(마지막: p1.fill())')
  // 스크립트가 오류를 잡고 넘어가도 멈춘 것은 멈춘 것이다.
  const caught = await script(`try { await space.page('p1').click('@1') } catch {}`, () => {
    throw { code: 'waiting_approval', message: '기다린다.' }
  })
  expect(caught.exit).toBe(3)
})

test.each([['create'], ['create', '--name', ' '], ['run'], ['nope'], ['create', '--name', 'a', '--ticket', 'x']])(
  '잘못된 사용법: %s',
  async (...argv) => expect(await run(['browser', ...argv], rig().io)).toBe(2),
)

test('스크립트의 동작을 차례로 보내고 마지막에 상태를 적는다', async () => {
  const r = await script(
    `const page = await space.newPage('http://localhost:5173')
await page.fill('loc=role:textbox[name=이름]', 'krill')
await page.click('loc=role:button[name=저장]', { timeout: 3000 })
await page.select('@3', '유료')
await page.waitForText('저장했습니다')
console.log(await page.snapshot({ interactive: true }))
console.log(page.name, page.url(), page.title(), (await space.pages()).length, { a: 1 })
await space.page('p2').close()`,
    (a) => (a.action?.do === 'snapshot' ? { value: 'page "요금제"' } : {}),
  )
  expect(r.err).toBe('')
  expect(r.exit).toBe(0)
  expect(r.acts).toEqual([
    { open: 'http://localhost:5173' },
    { page: 'p1', action: { do: 'fill', target: 'loc=role:textbox[name=이름]', text: 'krill' } },
    { page: 'p1', action: { do: 'click', target: 'loc=role:button[name=저장]', timeout: 3000 } },
    { page: 'p1', action: { do: 'select', target: '@3', values: ['유료'] } },
    { page: 'p1', action: { do: 'waitForText', text: '저장했습니다' } },
    { page: 'p1', action: { do: 'snapshot', interactive: true } },
    { close: 'p2' },
  ])
  expect(r.out).toBe(`page "요금제"\np1 http://localhost:5173/ 요금제 2 { a: 1 }\n${STATUS}`)
})

test('evaluate는 함수와 인자를 글로 바꿔 보낸다', async () => {
  const r = await script(
    `const p = space.page('p1')
console.log(await p.evaluate((s) => document.querySelector(s).textContent, '#a'), await p.evaluate('1 + 1'))`,
    () => ({ value: 2 }),
  )
  expect(r.acts.map((a) => a.action!.code)).toEqual(['((s) => document.querySelector(s).textContent)("#a")', '1 + 1'])
  expect(r.out).toBe(`2 2\n${STATUS}`)
})

test('실패하면 코드와 스크립트의 줄을 알리고, 상태는 그래도 적는다', async () => {
  const r = await script(`const p = space.page('p1')\n\nawait p.click('@9')\nconsole.log('안 나옴')`, () => {
    throw { code: 'stale_ref', message: '다시 읽는다.' }
  })
  expect(r.exit).toBe(1)
  expect(r.err).toMatch(/stale_ref: 다시 읽는다\./)
  expect(r.err).toContain('script.js:3')
  expect(r.out).toBe(STATUS)
  const own = await script(`\nnull.x`)
  expect([own.exit, own.err]).toEqual([1, expect.stringMatching(/TypeError[\s\S]*script\.js:2/)])
  const syntax = await script(`await space.pages()\nconst = 1`)
  expect([syntax.exit, syntax.err]).toEqual([1, expect.stringMatching(/script\.js:2[\s\S]*SyntaxError/)])
})

test('스크립트가 오류를 잡아 이어 갈 수 있다', async () => {
  const r = await script(`try { await space.page('p1').click('@9') } catch (e) { console.log('잡음', e.code) }`, () => {
    throw { code: 'stale_ref', message: 'x' }
  })
  expect([r.exit, r.out]).toEqual([0, `잡음 stale_ref\n${STATUS}`])
})

test('await를 빠뜨려도 끝까지 기다리고 실패를 알린다', async () => {
  const late = (fail: boolean) => async () => {
    await new Promise((r) => setTimeout(r, 20))
    if (fail) throw { code: 'not_found', message: '없다' }
    return {}
  }
  const bad = await script(`space.page('p1').click('@9')`, late(true))
  expect([bad.exit, bad.err]).toEqual([1, expect.stringMatching(/await[\s\S]*not_found: 없다/)])
  const ok = await script(`space.page('p1').click('@9')`, late(false))
  expect([ok.exit, ok.err]).toEqual([0, expect.stringContaining('await')])
})

test('도우미 함수 앞의 await를 빠뜨려도 남은 동작까지 하고 알린다', async () => {
  const seen: string[] = []
  const slow = (fail: boolean) => async (act: Act) => {
    const a = act.action!
    await new Promise((r) => setTimeout(r, 10))
    seen.push(String(a.do))
    if (fail && a.do === 'click') throw { code: 'not_found', message: '없다' }
    return {}
  }
  const save = (body: string) => `const p = space.page('p1')
async function save() { ${body} }
save()`
  const two = `await p.fill('@1', 'a'); await p.click('@2')`
  const ok = await script(save(two), slow(false))
  expect(seen).toEqual(['fill', 'click'])
  expect([ok.exit, ok.err]).toEqual([0, expect.stringContaining('await')])
  // 함수 안에서 잡은 실패도, 잡지 않은 실패도 조용히 넘어가지 않는다.
  const caught = await script(save(`try { ${two} } catch {}`), slow(true))
  expect(caught.err).toContain('await')
  const bad = await script(save(two), slow(true))
  expect([bad.exit, bad.err]).toEqual([1, expect.stringContaining('not_found: 없다')])
  expect(bad.out.trim().split('\n').at(-1)).toBe(STATUS.trim())
})

test('경고 창, 새 창, 알림은 부르지 않아도 적는다', async () => {
  const r = await script(`const x = await space.page('p1').click('@1'); console.log(x.popups[0])`, () => ({
    notes: ['이동이 아직 끝나지 않았다.'],
    popups: ['p2'],
    dialog: { type: 'confirm', message: '지울까요' },
  }))
  expect(r.out).toBe(`p2\n${STATUS}`)
  expect(r.err).toBe(
    '! p1: 이동이 아직 끝나지 않았다.\n! p1: 새 페이지가 열렸다: p2\n! p1: confirm 창이 떴다: "지울까요". acceptDialog()나 dismissDialog()로 답한다.\n',
  )
})

test('화면 그림은 파일로 저장하고 경로를 준다', async () => {
  const png = Buffer.from('그림').toString('base64')
  const r = rig({ stdin: '' })
  const file = join(r.dir, 'a.png')
  const s = await script(
    `const p = space.page('p1')\nconsole.log(await p.screenshot({ path: ${JSON.stringify(file)}, full: true }))\nconsole.log(await p.screenshot())`,
    () => ({ value: png }),
  )
  const [first, second] = s.out.split('\n')
  expect(first).toBe(file)
  expect(readFileSync(file, 'utf8')).toBe('그림')
  expect(second).toMatch(/\.png$/)
  expect(existsSync(second!)).toBe(true)
  expect(s.acts[0]!.action).toEqual({ do: 'screenshot', full: true })
})

test('올릴 파일은 명령이 읽을 수 있는지 먼저 본다', async () => {
  const r = rig()
  const file = join(r.dir, 'a.txt')
  writeFileSync(file, 'x')
  const ok = await script(`await space.page('p1').upload('@1', ${JSON.stringify(file)})`)
  expect(ok.acts[0]!.action).toEqual({ do: 'upload', target: '@1', paths: [file] })
  const bad = await script(`await space.page('p1').upload('@1', '/no/such')`)
  expect([bad.exit, bad.acts, bad.err]).toEqual([1, [], expect.stringContaining('/no/such')])
})

test('실행을 열지 못하면 스크립트를 돌리지 않는다', async () => {
  const r = rig({
    stdin: 'console.log(1)',
    status: 409,
    reply: { code: 'busy', message: '다른 스크립트가 실행 중이다.' },
  })
  expect(await run(['browser', 'run', 'sp_x'], r.io)).toBe(1)
  expect(r.out()).toBe('')
  expect(r.err()).toContain('다른 스크립트가 실행 중이다.')
})
