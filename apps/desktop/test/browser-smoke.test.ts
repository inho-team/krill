import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserService } from '@krill/server'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// 빌드한 앱에서 WebContentsView 페이지 호스트를 확인한다. 데이터는 임시 폴더, 창은 숨긴다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
declare global {
  var krillBrowser: BrowserService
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
    args: [main],
    env: { ...process.env, KRILL_USER_DATA: userData, KRILL_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('header', { timeout: 30_000 })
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
  (await app.evaluate(() => globalThis.krillBrowser.snapshot().pages)).filter((p) => p.id !== keeper)
const page = async (id: string) => (await pages()).find((p) => p.id === id)
const openMine = (url: string) => app.evaluate((_e, u) => globalThis.krillBrowser.openMine(u).id, url)
const closeMine = (id: string) => app.evaluate((_e, i) => globalThis.krillBrowser.closePage(i), id)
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
  const space = await app.evaluate((_e, url) => {
    const { id } = globalThis.krillBrowser.createSpace('시험')
    globalThis.krillBrowser.openPage(id, url)
    return id
  }, `${site.url}/agent?t=${title}`)
  await expect.poll(() => pidOf(title), { timeout: 10_000 }).toBeTypeOf('number')
  return space
}
const closeSpace = (id: string) => app.evaluate((_e, i) => globalThis.krillBrowser.closeSpace(i), id)
const bridge = <T>(fn: string) => win.evaluate<T>(`(${fn})(window.krill.browser)`)

test('내 탭: 제목·주소·뒤로 가기 상태가 목록에 온다', async () => {
  const id = await openMine(`${site.url}/a?t=first`)
  await loaded(id)
  expect(await page(id)).toMatchObject({ title: 'first', url: `${site.url}/a?t=first`, canGoBack: false })
  await app.evaluate((_e, a) => globalThis.krillBrowser.navigate(a.id, a.url), { id, url: `${site.url}/b?t=second` })
  await expect.poll(() => page(id)).toMatchObject({ title: 'second', canGoBack: true, loading: false })
  await app.evaluate((_e, i) => globalThis.krillBrowser.back(i), id)
  await expect.poll(() => page(id)).toMatchObject({ title: 'first', canGoBack: false })
  await closeMine(id)
})

test('페이지에는 krill·Node 기능이 없고 앱 이름도 보이지 않는다', async () => {
  const id = await openMine(`${site.url}/?t=bare`)
  await loaded(id)
  expect(await run('bare', '[typeof window.krill, typeof require, typeof process]')).toEqual(Array(3).fill('undefined'))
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
  await app.evaluate((_e, a) => globalThis.krillBrowser.navigate(a.id, a.url), { id, url: `${site.url}/?t=inside` })
  await expect.poll(() => page(id)).toMatchObject({ title: 'inside', loading: false })
  expect(await page(id)).not.toHaveProperty('error')
  expect(await run('inside', `fetch('${krill}/', { mode: 'no-cors' }).then(() => 'ok', () => 'blocked')`)).toBe(
    'blocked',
  )
  expect(await run('inside', `fetch('/ok', { mode: 'no-cors' }).then(() => 'ok', () => 'blocked')`)).toBe('ok')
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
      BrowserWindow.getAllWindows()[0]!.contentView.children.map((v) => v.getBounds()),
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

test('에이전트 페이지는 krill 화면이 놓을 수 없고, 권한 요청과 경고 창도 바로 끝난다', async () => {
  const space = await agentPage('agentC')
  expect(await bridge(`(b) => b.capture('${space}-p1')`)).toBe('')
  expect(
    await run(
      'agentC',
      `new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('ok'), (e) => r(e.code)))`,
    ),
  ).toBe(1)
  expect(await run('agentC', `navigator.permissions.query({ name: 'notifications' }).then((p) => p.state)`)).toBe(
    'denied',
  )
  expect(await run('agentC', `alert('x'), confirm('y')`)).toBe(false)
  await closeSpace(space)
})

test('에이전트의 다운로드는 공간 폴더로 가고 닫으면 지워진다', async () => {
  const space = await agentPage('agentD')
  await run('agentD', `location.href = '/file'`)
  const root = join(userData, 'browser-downloads')
  const list = () => (existsSync(join(root, space)) ? readdirSync(join(root, space)) : [])
  await expect.poll(list, { timeout: 10_000 }).toEqual(['note.txt'])
  await closeSpace(space)
  expect(existsSync(join(root, space))).toBe(false)
})

test('⌘R은 초점이 있는 쪽만 새로고침한다', async () => {
  const id = await openMine(`${site.url}/?t=reloaded`)
  await loaded(id)
  await win.evaluate(() => ((window as unknown as { mark: number }).mark = 1))
  const hit = () => site.hits.filter((h) => h === '/?t=reloaded').length
  expect(hit()).toBe(1)
  await bridge(`(b) => b.place('${id}', { x: 300, y: 100, width: 400, height: 300 })`)
  await app.evaluate(({ webContents, Menu }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'reloaded')!
    // 숨긴 창은 초점을 받지 못하므로 초점만 흉내 낸다.
    wc.isFocused = () => true
    Menu.getApplicationMenu()!.getMenuItemById('reload')!.click()
  })
  await expect.poll(hit).toBe(2)
  expect(await win.evaluate(() => (window as unknown as { mark?: number }).mark)).toBe(1)
  await closeMine(id)
})

test('krill 화면이 다시 읽히면 놓았던 페이지를 뗀다', async () => {
  const id = await openMine(`${site.url}/?t=stuck`)
  await loaded(id)
  const count = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.contentView.children.length)
  const before = await count()
  await bridge(`(b) => b.place('${id}', { x: 300, y: 100, width: 400, height: 300 })`)
  await expect.poll(count).toBe(before + 1)
  // krill 화면 없이 글만 있는 주소로 옮겨 본다.
  await win.goto(`${new URL(win.url()).origin}/sw.js`)
  await expect.poll(count).toBe(before)
  await win.goto(new URL(win.url()).origin)
  await win.waitForSelector('header')
  await closeMine(id)
})

// 창을 닫으므로 마지막에 둔다.
test('창을 닫아도 페이지가 살아 있고, 공간을 닫으면 프로세스와 투명 창이 사라진다', async () => {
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
  await expect.poll(windows).toBe(0)
  expect(alive(minePid)).toBe(true)
  await closeMine(id)
  await expect.poll(() => alive(minePid), { timeout: 10_000 }).toBe(false)
})
