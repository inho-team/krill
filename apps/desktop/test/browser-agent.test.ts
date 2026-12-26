import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserPageAction, CliBrowserAct, CliBrowserResult } from '@pitter/protocol'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'
import { startSite } from './site.js'

// 빌드한 앱의 실제 Chromium에서 에이전트 동작을 확인한다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let userData: string
let site: Awaited<ReturnType<typeof startSite>>

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'krill-browser-test-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  // Playwright는 처리기가 없는 경고 창을 스스로 닫는다. Pitter가 답하는지 보려면 그대로 두게 한다.
  app.context().on('dialog', () => {})
  const win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

type Reply = { ok: CliBrowserResult } | { error: { code: string; message: string } }
/** 공간 하나를 열고 스크립트처럼 동작을 시킨다. 실패는 코드로 돌려준다. */
async function space(path: string) {
  const { id, run } = await app.evaluate(() => {
    const s = globalThis.pitterAgents.create({ name: '시험' })
    return { id: s.id, run: globalThis.pitterAgents.start(s.id).id }
  })
  const send = (input: CliBrowserAct) =>
    app.evaluate(
      (_e, a): Promise<Reply> =>
        globalThis.pitterAgents.act(a.run, a.input).then(
          (ok) => ({ ok }),
          (e: Error & { code?: string }) => ({ error: { code: e.code ?? 'none', message: e.message } }),
        ),
      { run, input },
    )
  const act = async (action: BrowserPageAction, page = 'p1') => {
    const r = await send({ page, action })
    if ('error' in r) throw Object.assign(new Error(`${r.error.code}: ${r.error.message}`), { code: r.error.code })
    return r.ok.receipt
  }
  const fails = async (action: BrowserPageAction) => {
    const r = await send({ page: 'p1', action: { timeout: 600, ...action } as BrowserPageAction })
    if (!('error' in r)) throw new Error(`실패해야 한다: ${JSON.stringify(r.ok.receipt)}`)
    return `${r.error.code} ${r.error.message}`
  }
  const close = () => app.evaluate((_e, i) => globalThis.pitterAgents.finish(i).catch(() => {}), id)
  onTestFinished(close)
  const opened = await send({ open: `${site.url}${path}` })
  expect(opened).toMatchObject({ ok: { page: 'p1' } })
  const read = async (o: Partial<Extract<BrowserPageAction, { do: 'snapshot' }>> = {}, page = 'p1') =>
    (await act({ do: 'snapshot', ...o }, page)).value as string
  const title = async (page = 'p1') => (await act({ do: 'evaluate', code: 'document.title' }, page)).value
  const click = (target: string) => act({ do: 'click', target })
  return {
    id,
    send,
    act,
    fails,
    read,
    title,
    click,
    close,
  }
}
const refOf = (text: string, label: string) => {
  const line = text.split('\n').find((l) => l.includes(label))
  const n = /\[ref=(\d+)\]/.exec(line ?? '')?.[1]
  if (!n) throw new Error(`${label}의 번호가 없다:\n${text}`)
  return `@${n}`
}

test('양식을 채우고 저장한다', async () => {
  const s = await space('/form')
  const file = join(userData, '사진.txt')
  writeFileSync(file, '내용')
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=이름]', text: 'krill 새우' })
  await s.act({ do: 'fill', target: 'loc=css:[name=pw]', text: 'hunter2' })
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=소개]', text: '첫 줄\n둘째 줄' })
  await s.act({ do: 'fill', target: 'loc=css:[name=day]', text: '2026-12-31' })
  await s.act({ do: 'select', target: 'loc=css:select', values: ['유료 요금'] })
  await s.act({ do: 'click', target: 'loc=role:checkbox[name=동의]' })
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=메모]', text: '새 메모' })
  await s.act({ do: 'upload', target: 'loc=css:[name=file]', paths: [file] })
  const text = await s.read()
  expect(text).toContain('textbox "이름" value="krill 새우"')
  expect(text).toContain('value=(가림)')
  expect(text).not.toContain('hunter2')
  expect(text).toMatch(/textbox "메모" value="새 메모"/)
  expect(text).toMatch(/checkbox "동의" checked/)
  await s.click('loc=role:button[name=저장]')
  await s.act({ do: 'waitForText', text: '저장했습니다' })
  const out = (await s.act({ do: 'evaluate', code: 'document.querySelector("#out").textContent' })).value as string
  expect(JSON.parse(out.replace('저장했습니다 ', ''))).toEqual([
    ['name', 'krill 새우'],
    ['pw', 'hunter2'],
    ['bio', '첫 줄\n둘째 줄'],
    ['day', '2026-12-31'],
    ['plan', 'p'],
    ['ok', 'on'],
    ['file', '사진.txt'],
  ])
  // 다시 적으면 이어 쓰지 않고 바꾼다. 빈 글이면 지운다.
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=이름]', text: '둘' })
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=소개]', text: '' })
  expect(
    (await s.act({ do: 'evaluate', code: 'document.forms[0].name.value + "|" + document.forms[0].bio.value' })).value,
  ).toBe('둘|')
  expect(await s.fails({ do: 'fill', target: 'loc=css:[name=day]', text: '내일' })).toMatch(
    /^not_actionable .*2026-12-31/,
  )
  expect(await s.fails({ do: 'select', target: 'loc=css:select', values: ['없음'] })).toMatch(
    /^not_found .*무료, 유료 요금/,
  )
  await s.close()
})

test('iframe과 shadow DOM 안, 화면 밖의 것도 읽고 누른다', async () => {
  const s = await space('/deep')
  const view = await s.read()
  expect(view).toContain('iframe "다른"')
  expect(view).not.toContain('먼 곳')
  const text = await s.read({ full: true })
  expect(text.match(/button "안쪽"/g)).toHaveLength(2)
  expect(await s.fails({ do: 'click', target: 'loc=role:button[name=안쪽]' })).toMatch(/^ambiguous .*@\d+.*@\d+/)
  const [same, other] = text
    .split('\n')
    .filter((l) => l.includes('button "안쪽"'))
    .map((l) => `@${/ref=(\d+)/.exec(l)![1]}`)
  await s.click(other!)
  let now = await s.read({ full: true })
  expect(now.match(/안쪽 눌림 true/g)).toHaveLength(1)
  await s.click(same!)
  now = await s.read({ full: true })
  expect(now.match(/안쪽 눌림 true/g)).toHaveLength(2)
  const fields = now
    .split('\n')
    .filter((l) => l.includes('textbox "안칸"'))
    .map((l) => `@${/ref=(\d+)/.exec(l)![1]}`)
  for (const [i, f] of fields.entries()) await s.act({ do: 'fill', target: f, text: `글${i}` })
  expect(await s.read({ full: true })).toMatch(/value="글0"[\s\S]*value="글1"/)
  await s.click('loc=css:#sh')
  expect(await s.title()).toBe('그늘 누름')
  await s.click('text=먼 곳')
  expect(await s.title()).toBe('먼 곳 누름')
  expect(await s.read({ within: 'loc=css:iframe[title=같은]' })).toMatch(/^iframe "같은"/)
  await s.close()
})

test('누를 수 없는 것은 이유를 알리고, 늦게 나타나는 것은 기다린다', async () => {
  const s = await space('/tricky')
  expect(await s.fails({ do: 'click', target: 'loc=role:button[name=덮임]' })).toMatch(/^not_actionable .*div#cover/)
  expect(await s.fails({ do: 'click', target: 'loc=role:button[name=꺼짐]' })).toMatch(/^not_actionable .*꺼져/)
  expect(await s.fails({ do: 'click', target: 'loc=role:button[name=없음]' })).toMatch(/^not_found/)
  expect(await s.fails({ do: 'click', target: 'loc=css:[[' })).toMatch(/^bad_request/)
  expect(await s.fails({ do: 'waitForText', text: '오지 않음' })).toMatch(/^timeout/)
  await s.click('loc=role:button[name=불러오기]')
  await s.click('loc=role:button[name=늦게 온 것]')
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=칸]', text: 'abc' })
  expect(await s.title()).toBe('칸 abc')
  await s.act({ do: 'press', keys: 'Meta+A' })
  await s.act({ do: 'press', keys: 'x' })
  expect(await s.title()).toBe('칸 x')
  await s.act({ do: 'press', keys: 'Enter' })
  expect(await s.title()).toBe('엔터')
  await s.act({ do: 'drag', from: 'text=끌 것', to: 'loc=role:region[name=놓을곳]' })
  expect(await s.read()).toContain('놓음 42')
  await s.close()
})

test('이동하면 예전 번호는 stale_ref이고, 사라진 요소도 그렇다', async () => {
  const s = await space('/tricky')
  const gone = refOf(await s.read(), 'button "사라짐"')
  await s.click(gone)
  expect(await s.fails({ do: 'click', target: gone })).toMatch(/^stale_ref/)
  const link = refOf(await s.read(), 'link "이동"')
  await s.click(link)
  // 이동이 끝난 뒤에 돌아오므로 바로 새 문서를 읽는다.
  expect(await s.title()).toBe('가입')
  expect(await s.fails({ do: 'click', target: link })).toMatch(/^stale_ref/)
  expect(await s.fails({ do: 'click', target: '@999' })).toMatch(/^stale_ref/)
  await s.act({ do: 'back' })
  expect(await s.title()).toBe('까다로움')
  await s.act({ do: 'goto', url: `${site.url}/form#a` })
  await s.act({ do: 'goto', url: `${site.url}/form#b` })
  await s.act({ do: 'waitForURL', url: '/form#b' })
  expect(await s.fails({ do: 'goto', url: 'http://127.0.0.1:59999/' })).toMatch(/^navigation_failed .*REFUSED/)
  await s.close()
})

test('경고 창을 결과에 담고, 답하기 전까지 다른 동작은 바로 실패한다', async () => {
  const s = await space('/tricky')
  expect((await s.click('loc=role:button[name=알림]')).dialog).toEqual({ type: 'alert', message: '정말?' })
  const at = Date.now()
  expect(await s.fails({ do: 'snapshot' })).toMatch(/^dialog_open .*정말\?/)
  expect(Date.now() - at).toBeLessThan(500)
  await s.act({ do: 'dialog', accept: true })
  expect(await s.title()).toBe('답함')
  expect((await s.click('loc=role:button[name=확인]')).dialog?.type).toBe('confirm')
  await s.act({ do: 'dialog', accept: false })
  expect(await s.title()).toBe('안 지움')
  expect(await s.fails({ do: 'dialog', accept: true })).toMatch(/^not_found/)
  await s.close()
})

test('새 창을 같은 공간의 페이지로 열고 그 안에서 동작한다', async () => {
  const s = await space('/tricky')
  expect((await s.click('loc=role:button[name=새 창]')).popups).toEqual(['p2'])
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=이름]', text: '둘째' }, 'p2')
  expect(await s.read({}, 'p2')).toContain('value="둘째"')
  expect(await s.title()).toBe('까다로움')
  await s.close()
})

test('evaluate는 읽기만 하고, 화면을 그림으로 준다', async () => {
  const s = await space('/tricky')
  const run = (code: string) => s.act({ do: 'evaluate', code })
  expect((await run('[...document.querySelectorAll("button")].length')).value).toBeGreaterThan(5)
  expect((await run('({ a: [1, null], b: "글" })')).value).toEqual({ a: [1, null], b: '글' })
  for (const code of [
    'document.title = "x"',
    'setTimeout(() => 1, 0)',
    'fetch("/x")',
    'document.querySelector("button").click()',
    'window.z = 1',
  ])
    expect(await s.fails({ do: 'evaluate', code })).toMatch(/^script_error .*읽는 데만/)
  expect(await s.fails({ do: 'evaluate', code: 'nope.x' })).toMatch(/^script_error .*nope is not defined/)
  const size = async (full: boolean) => {
    const png = Buffer.from((await s.act({ do: 'screenshot', full })).value as string, 'base64')
    return [png.subarray(1, 4).toString(), png.length > 1000]
  }
  expect([await size(false), await size(true)]).toEqual([
    ['PNG', true],
    ['PNG', true],
  ])
  await s.close()
})

test('요소 1,000개를 1초 안에 읽고, 길면 잘렸다고 적는다', async () => {
  const s = await space('/many')
  await s.read({ full: true })
  const at = Date.now()
  const text = await s.read({ full: true, max: 100_000 })
  expect(Date.now() - at).toBeLessThan(1000)
  expect(text.match(/\[ref=/g)).toHaveLength(1000)
  expect(await s.read({ full: true })).toMatch(/… 잘렸다/)
  await s.close()
})

test('사용자의 창, 초점, 클립보드를 건드리지 않는다', async () => {
  const s = await space('/tricky')
  const state = () =>
    app.evaluate(({ BrowserWindow, clipboard }) => ({
      windows: BrowserWindow.getAllWindows().length,
      focused: BrowserWindow.getFocusedWindow()?.id ?? null,
      clip: clipboard.readText(),
    }))
  const before = await state()
  expect((await s.act({ do: 'click', target: 'loc=css:input[type=file]' })).notes).toEqual([
    expect.stringContaining('upload'),
  ])
  await s.click('loc=role:button[name=인쇄]')
  expect(await s.title()).toBe('인쇄 뒤')
  await s.click('loc=role:button[name=복사]')
  expect(await s.title()).toBe('복사 false')
  expect(await s.fails({ do: 'press', keys: 'Meta+C' })).toMatch(/^bad_request/)
  expect(await state()).toEqual(before)
  await s.close()
})

test('공간 네 개가 동시에 움직여도 서로 섞이지 않는다', async () => {
  const all = await Promise.all([0, 1, 2, 3].map(() => space('/form')))
  await Promise.all(
    all.map(async (s, i) => {
      await s.act({ do: 'fill', target: 'loc=role:textbox[name=이름]', text: `사람${i}` })
      await s.click('loc=role:button[name=저장]')
      await s.act({ do: 'waitForText', text: '저장했습니다' })
    }),
  )
  for (const [i, s] of all.entries()) {
    const text = await s.read()
    expect(text).toContain(`"사람${i}"`)
    expect(text.match(/사람\d/g)!.every((x) => x === `사람${i}`)).toBe(true)
  }
  // 투명 창은 없애지 않고 감췄다가 다시 쓴다. 공간을 닫는 중에 없애면 드물게 앱이 죽는다.
  const stage = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter((w) => w.getTitle() === 'Pitter browser')
        .map((w) => ({ id: w.id, visible: w.isVisible(), pages: w.contentView.children.length })),
    )
  const [used] = await stage()
  expect(used!.visible).toBe(true)
  await Promise.all(all.map((s) => s.close()))
  await expect.poll(stage).toEqual([{ ...used, visible: false, pages: 0 }])
  const next = await space('/form')
  expect(await stage()).toEqual([{ ...used, pages: 1 }])
  await next.close()
})

/** 설치된 명령과 같은 방법으로(앱의 Electron을 Node로) Pitter를 실행한다. */
async function krill(argv: string[], script = '') {
  const bin = await app.evaluate(() => process.execPath)
  const child = spawn(bin, [fileURLToPath(new URL('../out/cli/pitter.mjs', import.meta.url)), ...argv], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PITTER_USER_DATA: userData },
    cwd: userData,
  })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (err += d))
  child.stdin.end(script)
  const code = await new Promise((done) => child.on('close', done))
  return { code, out, err }
}

test('krill 명령 둘이 각자의 공간에서 동시에 양식을 저장한다', async () => {
  const job = async (who: string) => {
    const made = await krill(['browser', 'create', '--name', who])
    expect(made).toMatchObject({ code: 0, err: '' })
    const id = /sp_\S+/.exec(made.out)![0]
    const ran = await krill(
      ['browser', 'run', id],
      `const { basename } = await import('node:path')
const page = await space.newPage('${site.url}/form')
const ref = /textbox "이름".*\\[ref=(\\d+)\\]/.exec(await page.snapshot())[1]
await page.fill('@' + ref, '${who}')
await page.click('loc=role:button[name=저장]')
await page.waitForText('저장했습니다')
console.log(basename(await page.screenshot({ path: '${who}.png' })), await page.evaluate((q) => document.querySelector(q).textContent, '#out'))`,
    )
    expect(ran.err).toBe('')
    expect(ran.code).toBe(0)
    expect(ran.out).toContain(`${who}.png 저장했습니다 [["name","${who}"]`)
    expect(ran.out).toContain(`[${id} "${who}" agent: p1 `)
    // 다음 실행에서 같은 페이지를 이어 쓴다.
    const again = await krill(
      ['browser', 'run', id],
      `console.log(await space.page('p1').evaluate('document.forms[0].name.value'))`,
    )
    expect(again.out.split('\n')[0]).toBe(who)
    expect(await krill(['browser', 'finish', id])).toMatchObject({ code: 0, out: `끝냄: ${id}\n` })
  }
  await Promise.all([job('하나'), job('둘')])
})

test('실행 중인 pitter 명령이 죽으면 공간이 바로 풀린다', async () => {
  const id = /sp_\S+/.exec((await krill(['browser', 'create', '--name', '죽음'])).out)![0]
  const bin = await app.evaluate(() => process.execPath)
  const child = spawn(bin, [fileURLToPath(new URL('../out/cli/pitter.mjs', import.meta.url)), 'browser', 'run', id], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PITTER_USER_DATA: userData },
  })
  child.stdin.end(`console.log('시작'); await new Promise((r) => setTimeout(r, 60_000))`)
  await new Promise((ok) => child.stdout.once('data', ok))
  expect((await krill(['browser', 'run', id], '1')).err).toContain('실행 중')
  child.kill('SIGKILL')
  await expect.poll(async () => (await krill(['browser', 'run', id], '1')).code, { timeout: 5000 }).toBe(0)
  await krill(['browser', 'finish', id])
})

test('에이전트가 만든 공간을 Pitter 화면에서 보고 끝낸다', async () => {
  const s = await space('/form')
  const win = await app.firstWindow()
  expect(await win.getByRole('img', { name: '양식' }).count()).toBe(0)
  await win
    .locator('.rail')
    .getByRole('button', { name: /^(채널|Channels)$/ })
    .click()
  await win
    .getByRole('group', { name: /브라우저 공간|Browser spaces/ })
    .getByText('시험')
    .click()
  const pane = win.getByRole('region', { name: '시험' })
  const img = pane.getByRole('img')
  await img.waitFor()
  const size = await img.evaluate((c: HTMLCanvasElement) => c.width / c.height)
  expect(size).toBeCloseTo(1280 / 800, 1)
  // 조작하면 그림이 바뀌고 누른 자리가 보인다.
  const drawn = () => img.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  const before = await drawn()
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=이름]', text: '보이는 글' })
  await s.click('loc=role:button[name=저장]')
  await expect.poll(drawn).not.toBe(before)
  await pane.locator('.agent-cursor svg').waitFor()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, 'agent-cursor.png') })
  await pane.getByRole('button', { name: /공간 끝내기|End space/ }).click()
  await pane.waitFor({ state: 'detached' })
  expect(await s.send({ page: 'p1', action: { do: 'reload' } })).toHaveProperty('error')
})

test('열리자마자 경고 창을 띄우는 새 창에도 답할 수 있다', async () => {
  const s = await space('/windows')
  await s.send({ page: 'p1', action: { do: 'click', target: 'loc=role:button[name=경고 새 창]', timeout: 2000 } })
  const at = Date.now()
  await expect
    .poll(async () => JSON.stringify(await s.send({ page: 'p2', action: { do: 'snapshot' } })), {
      timeout: 5000,
    })
    .toMatch(/dialog_open.*만료/)
  await s.act({ do: 'dialog', accept: true }, 'p2')
  expect(await s.read({}, 'p2')).toContain('본문')
  expect(await s.title('p2')).toBe('답한 뒤')
  expect(Date.now() - at).toBeLessThan(5000)
  expect(await s.title()).toBe('여는 곳')
})

test('새 창에서도 처음부터 인쇄와 복사가 막혀 있다', async () => {
  const s = await space('/windows')
  await s.click('loc=role:button[name=빈 창]')
  expect(await s.title()).toBe('빈 창 false,false')
  await s.click('loc=role:button[name=영수증]')
  await expect.poll(() => s.title('p3')).toBe('인쇄 false')
})

test('iframe을 덮은 요소를 대신 누르지 않는다', async () => {
  const s = await space('/traps')
  const refs = (await s.read({ full: true })).match(/button "안쪽" \[ref=(\d+)\]/g)!.map((x) => `@${/\d+/.exec(x)![0]}`)
  expect(refs).toHaveLength(2)
  for (const r of refs) expect(await s.fails({ do: 'click', target: r })).toMatch(/^not_actionable .*덮고/)
  expect(await s.title()).toBe('함정')
})

test('초점을 받지 못하는 대상에 보낸 키가 다른 요소로 가지 않는다', async () => {
  const s = await space('/traps')
  await s.act({ do: 'press', keys: 'Shift', target: 'loc=css:#del' }).catch(() => {})
  await s.act({ do: 'press', keys: 'Tab', target: 'loc=css:#del' }).catch(() => {})
  await s.act({ do: 'press', keys: 'ArrowDown', target: 'loc=css:#del' })
  expect(await s.fails({ do: 'press', keys: 'Enter', target: 'loc=css:#save' })).toMatch(/^not_actionable .*꺼져/)
  expect(await s.fails({ do: 'press', keys: 'Enter', target: 'loc=css:#plain' })).toMatch(/^not_actionable .*초점/)
  expect(await s.title()).toBe('함정')
})

/** 화면에 떠 있는 이 앱의 메뉴와 고르개 창 수(macOS). 운영체제의 메뉴는 Electron이 모른다. */
async function menus(): Promise<number> {
  const pids = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.pid))
  const code = `ObjC.import('CoreGraphics'); const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0)))
    all.filter((w) => ${JSON.stringify(pids)}.includes(w.kCGWindowOwnerPID) && (w.kCGWindowLayer > 0 || /color/i.test(w.kCGWindowName || ''))).length`
  const child = spawn('osascript', ['-l', 'JavaScript', '-e', code])
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  await new Promise((done) => child.on('close', done))
  if (!/^\d+\s*$/.test(out)) throw new Error(`창 목록을 읽지 못했다: ${out}`)
  return Number(out)
}

test.runIf(process.platform === 'darwin')('드롭다운과 고르개가 사용자 화면에 메뉴를 띄우지 않는다', async () => {
  const s = await space('/pickers')
  const before = await menus()
  expect(await s.fails({ do: 'click', target: 'loc=css:#s' })).toMatch(/^not_actionable .*select/)
  expect(await s.fails({ do: 'click', target: 'loc=css:#c' })).toMatch(/^not_actionable .*fill/)
  expect(await s.fails({ do: 'press', keys: 'ArrowDown', target: 'loc=css:#s' })).toMatch(/^not_actionable .*select/)
  await s.click('loc=role:button[name=열기]')
  expect(await s.title()).toBe('열려고 함')
  await s.click('loc=css:#d')
  await s.act({ do: 'press', keys: 'Space', target: 'loc=css:#d' })
  await new Promise((r) => setTimeout(r, 400))
  expect(await menus()).toBe(before)
  await s.click('loc=css:#l')
  await s.act({ do: 'press', keys: 'ArrowDown' })
  await new Promise((r) => setTimeout(r, 400))
  expect(await menus(), 'datalist').toBe(before)
  // 여러 개를 고르는 목록과 고르기, 채우기는 그대로 된다.
  await s.act({ do: 'select', target: 'loc=css:#s', values: ['유료'] })
  await s.act({ do: 'fill', target: 'loc=css:#c', text: '#ff0000' })
  expect((await s.act({ do: 'evaluate', code: 's.value + c.value' })).value).toBe('유료#ff0000')
  expect(
    await app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .filter((w) => /pickers/.test(w.getURL()))
        .map((w) => w.isAudioMuted()),
    ),
  ).toEqual([true])
})
