import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserAgents, BrowserService } from '@pitter/server'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// 빌드한 앱에서 WebContentsView 페이지 호스트를 확인한다. 데이터는 임시 폴더, 창은 숨긴다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
declare global {
  var pitterBrowser: BrowserService
  var pitterAgents: BrowserAgents
}
let app: ElectronApplication
let win: Page
let userData: string
let keeper: string
let site: Awaited<ReturnType<typeof startSite>>

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'krill-browser-test-'))
  app = await electron.launch({
    // CI 맥에는 카메라가 없어, 없으면 권한을 묻기 전에 실패한다.
    args: [main, '--use-fake-device-for-media-stream'],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  // 화면은 보던 탭을 놓는다. 빈 탭을 보게 해 두어 시험이 직접 놓는 것과 섞이지 않게 한다.
  keeper = await openMine('about:blank')
  await win.waitForSelector(`[data-tab="browser-${keeper}"]`)
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

const pages = async () =>
  (await app.evaluate(() => globalThis.pitterBrowser.snapshot().pages)).filter((p) => p.id !== keeper)
const page = async (id: string) => (await pages()).find((p) => p.id === id)
const openMine = (url: string) => app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, url)
const closeMine = (id: string) => app.evaluate((_e, i) => globalThis.pitterBrowser.closePage(i), id)
const loaded = (id: string) => expect.poll(async () => (await page(id))?.loading, { timeout: 10_000 }).toBe(false)
/** 제목으로 페이지를 찾아 그 안에서 실행한다. */
const run = <T>(title: string, code: string): Promise<T> =>
  app.evaluate(
    async ({ webContents }, a) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === a.title)
      if (!wc) throw new Error(`페이지가 없다: ${a.title}`)
      return (await wc.executeJavaScript(a.code, true)) as T
    },
    { title, code },
  )
/** 사용자가 페이지를 누른 것처럼 입력을 보낸다. */
const gesture = (title: string) =>
  app.evaluate(({ webContents }, t) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === t)!
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'A' })
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'A' })
    return new Promise<void>((r) => setTimeout(r, 100))
  }, title)
const pidOf = (title: string) =>
  app.evaluate(
    ({ webContents }, t) =>
      webContents
        .getAllWebContents()
        .find((w) => w.getTitle() === t)
        ?.getOSProcessId(),
    title,
  )
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/** 에이전트 공간에 페이지를 열고 다 읽을 때까지 기다린다. */
async function agentPage(title: string): Promise<string> {
  return app.evaluate(async (_e, url) => {
    const { pitterAgents: agents } = globalThis
    const { id } = agents.create({ name: '시험' })
    const run = agents.start(id)
    await agents.act(run.id, { open: url })
    run.end()
    return id
  }, `${site.url}/?t=${title}`)
}
const closeSpace = (id: string) => app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)
const bridge = <T>(fn: string) => win.evaluate<T>(`(${fn})(window.pitter.browser)`)

test('내 탭: 제목·주소·뒤로 가기 상태가 목록에 온다', async () => {
  const id = await openMine(`${site.url}/a?t=first`)
  await loaded(id)
  expect(await page(id)).toMatchObject({ title: 'first', url: `${site.url}/a?t=first`, canGoBack: false })
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/b?t=second` })
  await expect.poll(() => page(id)).toMatchObject({ title: 'second', canGoBack: true, loading: false })
  await app.evaluate((_e, i) => globalThis.pitterBrowser.back(i), id)
  await expect.poll(() => page(id)).toMatchObject({ title: 'first', canGoBack: false })
  await closeMine(id)
})

test('페이지가 콘솔에 남긴 줄을 로그로 읽고, 탭을 닫으면 버린다', async () => {
  const id = await openMine(`${site.url}/a?t=console`)
  await loaded(id)
  const log = () =>
    win.evaluate(async (pageId) => {
      const { sessionToken } = (window as unknown as { pitter: { sessionToken: string } }).pitter
      const r = await fetch('/api/v1/logs/read', {
        method: 'POST',
        headers: { authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({ source: { kind: 'page', pageId } }),
      })
      return (await r.json()) as { lines: { level: string; text: string }[] }
    }, id)
  await run('console', `console.warn('조심', 3); console.error('실패'); 0`)
  // 묶지 않은 Electron은 개발용 경고를 먼저 남긴다.
  await expect
    .poll(async () => (await log()).lines.slice(-2))
    .toMatchObject([
      { level: 'warn', text: '조심 3' },
      { level: 'error', text: '실패' },
    ])
  await closeMine(id)
  expect((await log()).lines).toEqual([])
})

test('페이지에는 Pitter·Node 기능이 없고 앱 이름도 보이지 않는다', async () => {
  const id = await openMine(`${site.url}/?t=bare`)
  await loaded(id)
  expect(await run('bare', '[typeof window.pitter, typeof require, typeof process]')).toEqual(
    Array(3).fill('undefined'),
  )
  const ua = await run<string>('bare', 'navigator.userAgent')
  expect(ua).toMatch(/Electron\//)
  expect(ua).not.toMatch(/krill/i)
  await closeMine(id)
})

test('공간끼리 로그인 저장소가 섞이지 않는다', async () => {
  const id = await openMine(`${site.url}/?t=mine`)
  await loaded(id)
  const read = '[document.cookie, localStorage.getItem("k")]'
  await run('mine', 'document.cookie = "s=me"; localStorage.setItem("k", "me")')
  const a = await agentPage('agentA')
  const b = await agentPage('agentB')
  expect(await run('agentA', read)).toEqual(['', null])
  await run('agentA', 'document.cookie = "s=a"; localStorage.setItem("k", "a")')
  expect(await run('agentB', read)).toEqual(['', null])
  expect(await run('mine', read)).toEqual(['s=me', 'me'])
  await Promise.all([closeSpace(a), closeSpace(b)])
  await closeMine(id)
})

test('새 창은 opener를 유지한 탭이 되고 스스로 닫으면 사라진다', async () => {
  const id = await openMine(`${site.url}/?t=opener`)
  await loaded(id)
  await gesture('opener')
  await run('opener', `void window.open('/popup?t=popup', 'login', 'width=400,height=500')`)
  await expect.poll(async () => (await pages()).map((p) => p.title)).toEqual(['opener', 'popup'])
  expect((await pages())[1]).toMatchObject({ openerId: id })
  await run('popup', `window.opener.document.title = 'done'; setTimeout(() => window.close(), 50)`)
  await expect.poll(async () => (await pages()).map((p) => p.title)).toEqual(['done'])
  await closeMine(id)
})

test('krill 포트는 이동·리다이렉트·하위 요청·새 창 모두 막힌다', async () => {
  const krill = new URL(win.url()).origin
  const id = await openMine(`${site.url}/redirect?to=${encodeURIComponent(`${krill}/`)}`)
  await expect.poll(async () => (await page(id))?.error?.code).toBe(-20)
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/?t=inside` })
  await expect.poll(() => page(id)).toMatchObject({ title: 'inside', loading: false })
  expect(await page(id)).not.toHaveProperty('error')
  expect(await run('inside', `fetch('${krill}/', { mode: 'no-cors' }).then(() => 'ok', () => 'blocked')`)).toBe(
    'blocked',
  )
  expect(await run('inside', `fetch('/ok', { mode: 'no-cors' }).then(() => 'ok', () => 'blocked')`)).toBe('ok')
  await gesture('inside')
  await run('inside', `void window.open('${krill}/'); location.href = '${krill}/'`)
  await expect.poll(async () => (await page(id))?.error?.code).toBe(-20)
  expect(await pages()).toHaveLength(1)
  await closeMine(id)
})

test('열지 못한 주소는 이유를 남기고 다시 열면 지운다', async () => {
  const id = await openMine('http://127.0.0.1:9/')
  await expect
    .poll(async () => (await page(id))?.error)
    .toMatchObject({ code: expect.any(Number), text: expect.stringMatching(/^ERR_/) })
  expect((await page(id))?.url).toBe('http://127.0.0.1:9/')
  await closeMine(id)
})

test('krill 화면이 알린 자리에 놓고, 떼면 정지 화면만 남는다', async () => {
  const id = await openMine(`${site.url}/?t=placed`)
  await loaded(id)
  const boundsOf = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getTitle() !== 'Pitter browser')!
        .contentView.children.map((v) => v.getBounds()),
    )
  const before = (await boundsOf()).length
  await bridge(`(b) => b.place('${id}', { x: 270.4, y: 100, width: 500, height: 300 })`)
  await expect.poll(async () => (await boundsOf()).slice(before)).toEqual([{ x: 270, y: 100, width: 500, height: 300 }])
  const shot = await bridge<string>(`(b) => b.capture('${id}')`)
  expect(shot).toMatch(/^data:image\/jpeg;base64,.{100}/)
  await bridge(`(b) => b.place('${id}', null)`)
  await expect.poll(async () => (await boundsOf()).length).toBe(before)
  // 이상한 값은 무시한다.
  await bridge(
    `(b) => { b.place('${id}', { x: NaN, y: 0, width: 1, height: 1 }); b.place('nope', null); b.place('${id}', 'x') }`,
  )
  expect(await bridge(`(b) => b.capture('nope')`)).toBe('')
  expect((await boundsOf()).length).toBe(before)
  await closeMine(id)
})

test('에이전트 페이지는 Pitter 화면이 놓을 수 없고, 권한 요청은 묻지 않고 거절된다', async () => {
  const space = await agentPage('agentC')
  // 놓을 수는 없고 보기만 한다.
  const views = () =>
    app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Pitter browser')!.contentView.children.length,
    )
  const before = await views()
  await bridge(`(b) => b.place('${space}-p1', { x: 0, y: 0, width: 300, height: 300 })`)
  expect(await bridge<string>(`(b) => b.capture('${space}-p1')`)).toMatch(/^data:image\/jpeg;base64,.{100}/)
  expect(await views()).toBe(before)
  expect(
    await run(
      'agentC',
      `new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('ok'), (e) => r(e.code)))`,
    ),
  ).toBe(1)
  expect(await run('agentC', `navigator.permissions.query({ name: 'notifications' }).then((p) => p.state)`)).toBe(
    'denied',
  )
  await closeSpace(space)
})

test('에이전트의 다운로드는 공간 폴더로 가고 닫으면 지워진다', async () => {
  const space = await agentPage('agentD')
  await run('agentD', `location.href = '/file'`)
  const root = join(userData, 'browser-downloads')
  const list = () => (existsSync(join(root, space)) ? readdirSync(join(root, space)) : [])
  await expect.poll(list, { timeout: 10_000 }).toEqual(['note.txt'])
  // 받은 앱을 열 때 macOS가 검사하도록 인터넷에서 받은 표시를 남긴다.
  const mark = () => execFileSync('/usr/bin/xattr', [join(root, space, 'note.txt')]).toString()
  await expect.poll(mark).toContain('com.apple.quarantine')
  await closeSpace(space)
  expect(existsSync(join(root, space))).toBe(false)
})

test('사용자가 누르지 않으면 새 창을 열지 못하고, 한 번 누르면 하나만 연다', async () => {
  const id = await openMine(`${site.url}/?t=ads`)
  await loaded(id)
  const burst = `for (let i = 0; i < 5; i++) window.open('/popup?t=ad' + i); 0`
  await run('ads', burst)
  expect(await pages()).toHaveLength(1)
  await gesture('ads')
  await run('ads', burst)
  await expect.poll(async () => (await pages()).map((p) => p.title)).toEqual(['ads', 'ad0'])
  // 연 탭을 닫아도 새 창은 남는다.
  await closeMine(id)
  await new Promise((r) => setTimeout(r, 300))
  expect((await pages()).map((p) => p.title)).toEqual(['ad0'])
  await closeMine((await pages())[0]!.id)
})

test('권한은 종류마다 따로 묻고, 다른 앱 열기는 기억하지 않는다', async ({ onTestFinished }) => {
  const id = await openMine(`${site.url}/?t=perm`)
  onTestFinished(() => closeMine(id))
  await loaded(id)
  await bridge(`(b) => b.place('${id}', { x: 300, y: 100, width: 400, height: 300 })`)
  await app.evaluate(({ dialog }) => {
    const log: string[] = []
    Object.assign(globalThis, { asked: log })
    dialog.showMessageBox = (async (_w: unknown, o: Electron.MessageBoxOptions) => {
      log.push(String(o.detail))
      await new Promise((r) => setTimeout(r, 50))
      return { response: 1, checkboxChecked: false }
    }) as unknown as typeof dialog.showMessageBox
  })
  const asked = () => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)
  const media = (c: string) =>
    run<string>('perm', `navigator.mediaDevices.getUserMedia(${c}).then(() => 'ok', (e) => e.name)`)
  expect(await media('{ audio: true }')).toBe('NotAllowedError')
  expect(await media('{ audio: true }')).toBe('NotAllowedError')
  expect(await asked()).toEqual([expect.stringMatching(/^(마이크|To use your microphone)/)])
  expect(await media('{ video: true }')).toBe('NotAllowedError')
  expect((await asked())[1]).toMatch(/^(카메라|To use your camera)/)
  // 같은 질문이 겹치면 하나만 띄운다.
  const geo = `new Promise((r) => navigator.geolocation.getCurrentPosition(() => r(0), () => r(1)))`
  await run('perm', `Promise.all([${geo}, ${geo}, ${geo}])`)
  expect(await asked()).toHaveLength(3)
  // 누르지 않았는데 다른 앱을 열려고 하면 묻지도 않는다.
  await run('perm', `location.href = 'krill-test-a:hello'`)
  await new Promise((r) => setTimeout(r, 200))
  expect(await asked()).toHaveLength(3)
  for (const scheme of ['krill-test-a', 'krill-test-a', 'krill-test-b']) {
    const n = (await asked()).length
    await gesture('perm')
    await run('perm', `location.href = '${scheme}:hello'`)
    await expect.poll(async () => (await asked()).slice(n)).toEqual([expect.stringContaining(scheme)])
    await new Promise((r) => setTimeout(r, 100))
  }
})

test('공간을 닫으면 받던 파일도 멈춘다', async () => {
  const space = await agentPage('agentE')
  await run('agentE', `location.href = '/slow-file'`)
  await expect.poll(() => site.open(), { timeout: 10_000 }).toBe(1)
  // 다운로드로 넘어가 파일을 쓰기 시작할 때까지 기다린다.
  const dir = join(userData, 'browser-downloads', space)
  await expect.poll(() => (existsSync(dir) ? readdirSync(dir).length : 0), { timeout: 10_000 }).toBe(1)
  await closeSpace(space)
  await expect.poll(() => site.open()).toBe(0)
})

test('보지 않은 탭만 메모리에서 내리고 같은 탭을 두 번 복원한다', async () => {
  const id = await openMine(site.url + '/?t=saver')
  const dirty = await openMine(site.url + '/?t=editing')
  await loaded(id)
  await loaded(dirty)
  await gesture('editing')
  const tick = (minutes: number) =>
    app.evaluate(({ webContents }, n) => {
      // Playwright에서 숨은 뷰도 캡처 중으로 표시된다. 이 두 시험 페이지만 캡처 여부를 제어한다.
      const views = webContents.getAllWebContents().filter((w) => ['saver', 'editing'].includes(w.getTitle()))
      const service = globalThis.pitterBrowser
      const original = performance.now
      let now = original.call(performance)
      try {
        for (const w of views) w.isBeingCaptured = () => false
        performance.now = () => now
        for (let i = 0; i < n; i++) {
          now += 60_000
          service['unloadIdle']()
        }
      } finally {
        performance.now = original
        for (const w of views) Reflect.deleteProperty(w, 'isBeingCaptured')
      }
    }, minutes)
  try {
    await tick(239)
    expect((await page(id))?.sleeping).toBeFalsy()
    for (let i = 0; i < 2; i++) {
      await tick(242)
      expect((await page(id))?.sleeping).toBe(true)
      expect((await page(dirty))?.sleeping).toBeFalsy()
      await win.locator(`[data-tab="browser-${id}"]`).click()
      await expect.poll(async () => !!(await page(id))?.sleeping).toBe(false)
      await loaded(id)
      expect((await page(id))?.title).toBe('saver')
      await win.locator(`[data-tab="browser-${keeper}"]`).click()
      await expect
        .poll(() =>
          app.evaluate(
            ({ BrowserWindow }) =>
              BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Pitter browser')?.contentView.children.length,
          ),
        )
        .toBe(0)
    }
  } finally {
    await closeMine(id)
    await closeMine(dirty)
  }
}, 20000)

test('krill 화면이 다시 읽히면 놓았던 페이지를 뗀다', async () => {
  const id = await openMine(`${site.url}/?t=stuck`)
  await loaded(id)
  const count = () =>
    app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Pitter browser')!.contentView.children.length,
    )
  const before = await count()
  await bridge(`(b) => b.place('${id}', { x: 300, y: 100, width: 400, height: 300 })`)
  await expect.poll(count).toBe(before + 1)
  // Pitter 화면 없이 글만 있는 주소로 옮겨 본다.
  await win.goto(`${new URL(win.url()).origin}/sw.js`)
  await expect.poll(count).toBe(before)
  await win.goto(new URL(win.url()).origin)
  await win.waitForSelector('.titlebar-left')
  await closeMine(id)
})

// 창을 닫으므로 마지막에 둔다.
test('창을 닫아도 페이지가 살아 있고, 공간을 닫으면 프로세스가 사라지고 투명 창은 감춰진다', async () => {
  const id = await openMine(`${site.url}/?t=mineLive`)
  await loaded(id)
  await bridge(`(b) => b.place('${id}', { x: 300, y: 100, width: 400, height: 300 })`)
  const space = await agentPage('agentLive')
  await run('agentLive', 'window.kept = 7')
  await run('mineLive', 'window.kept = 8')
  const pid = (await pidOf('agentLive'))!
  const minePid = (await pidOf('mineLive'))!
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  expect(await windows()).toBe(2)
  await win.close()
  await expect.poll(windows).toBe(1)
  expect(await run('agentLive', 'window.kept')).toBe(7)
  expect(await run('mineLive', 'window.kept')).toBe(8)
  expect(await pidOf('agentLive')).toBe(pid)
  await closeSpace(space)
  await expect.poll(() => alive(pid), { timeout: 10_000 }).toBe(false)
  const shown = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)
  await expect.poll(shown).toBe(0)
  expect(alive(minePid)).toBe(true)
  await closeMine(id)
  await expect.poll(() => alive(minePid), { timeout: 10_000 }).toBe(false)
})
