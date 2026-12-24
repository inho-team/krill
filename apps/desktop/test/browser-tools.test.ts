import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { BrowserAct, BrowserFound } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// 내 탭의 도구를 빌드한 앱에서 확인한다. 앱이 붙인 화면과 페이지를 실제로 놓은 채로 본다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
declare global {
  var pageTitled: (title: string) => Electron.WebContents
}
let app: ElectronApplication
let win: Page
let dir: string
let site: Awaited<ReturnType<typeof startSite>>
let secure: Server | undefined

beforeAll(async () => {
  site = await startSite()
  dir = mkdtempSync(join(tmpdir(), 'krill-browser-tools-'))
  app = await electron.launch({
    // 사이트별 규칙을 이 컴퓨터의 시험 서버로 확인한다.
    args: [main, '--lang=en', '--host-resolver-rules=MAP www.coupang.com 127.0.0.1'],
    env: { ...process.env, PITTER_USER_DATA: join(dir, 'data'), PITTER_TEST_HIDDEN: '1' },
  })
  // 듣는 곳이 없으면 Playwright가 페이지의 창을 먼저 닫아 버린다.
  app.context().on('dialog', () => {})
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  await app.evaluate(({ app: a }, d) => a.setPath('downloads', d), dir)
  // 앞 시험이 제목이 같은 탭을 남긴다. 창에 놓인 것을 먼저 고른다.
  await app.evaluate(({ BrowserWindow, webContents }) => {
    globalThis.pageTitled = (title) => {
      const placed = BrowserWindow.getAllWindows().flatMap((w) =>
        w.contentView.children.map((v) => (v as Electron.WebContentsView).webContents),
      )
      return [...placed, ...webContents.getAllWebContents()].find((w) => w?.getTitle() === title)!
    }
  })
  // 앱이 세션에 건 권한 처리기를 받아 둔다. 숨긴 창에서는 전체 화면 요청의 결과가 페이지에 오지 않는다.
  await app.evaluate(({ session }) => {
    const proto = Object.getPrototypeOf(session.defaultSession) as Electron.Session
    const set = proto.setPermissionRequestHandler
    proto.setPermissionRequestHandler = function (this: Electron.Session, h) {
      Object.assign(globalThis, { asked: h })
      return set.call(this, h)
    }
  })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  secure?.closeAllConnections()
  secure?.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

const page = (id: string) =>
  app.evaluate((_e, i) => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === i), id)
/** 탭을 열어 화면이 놓을 때까지 기다린다. */
async function open(url: string): Promise<string> {
  const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, url)
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await expect.poll(async () => (await page(id))?.loading, { timeout: 10_000 }).toBe(false)
  return id
}
const act = (id: string, a: BrowserAct) =>
  app.evaluate((_e, x) => globalThis.pitterBrowser.act(x.id, x.a), { id, a }) as Promise<BrowserFound | void>
const run = <T>(title: string, code: string): Promise<T> =>
  app.evaluate(async (_e, a) => (await globalThis.pageTitled(a.title).executeJavaScript(a.code, true)) as T, {
    title,
    code,
  })
const press = (title: string, keyCode: string, modifiers: ('meta' | 'control' | 'shift' | 'alt')[]) =>
  app.evaluate(
    (_e, a) => {
      const wc = globalThis.pageTitled(a.title)
      wc.sendInputEvent({ type: 'keyDown', keyCode: a.keyCode, modifiers: a.modifiers })
    },
    { title, keyCode, modifiers },
  )
const mod = process.platform === 'darwin' ? 'meta' : 'control'
const bounds = (title: string) =>
  app.evaluate(({ BrowserWindow }, t) => {
    for (const w of BrowserWindow.getAllWindows())
      for (const v of w.contentView.children) {
        const wc = (v as Electron.WebContentsView).webContents
        if (wc?.getTitle() === t) return v.getBounds()
      }
    return undefined
  }, title)
const info = async () => JSON.parse(await run<string>('도구', 'info()')) as [number, number, number, boolean, boolean]

test('앞뒤로 가고, 찾기는 개수와 순서를 준다', async () => {
  const id = await open(`${site.url}/?t=first`)
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/tools` })
  await expect.poll(async () => (await page(id))?.title).toBe('도구')
  await app.evaluate((_e, i) => globalThis.pitterBrowser.back(i), id)
  await expect.poll(() => page(id)).toMatchObject({ title: 'first', canGoForward: true })
  await act(id, { do: 'forward' })
  await expect.poll(() => page(id)).toMatchObject({ title: '도구', canGoForward: false, canGoBack: true })
  expect(await act(id, { do: 'find', text: '사과' })).toEqual({ active: 1, total: 3 })
  expect(await act(id, { do: 'find', text: '사과', next: true })).toEqual({ active: 2, total: 3 })
  expect(await act(id, { do: 'find', text: '사과', next: true, back: true })).toEqual({ active: 1, total: 3 })
  expect(await act(id, { do: 'find', text: '포도' })).toEqual({ active: 0, total: 0 })
  await act(id, { do: 'findEnd' })
})

test('브라우저 정보: 앱 이름은 빼고, 고른 대로 알리며, 모바일 화면과 막는 사이트에는 맞춰 바꾼다', async () => {
  const id = await open(`${site.url}/ua`)
  /** 요청에 적힌 것과, 문서를 열 때 페이지가 읽은 것. */
  const told = async (go: string) => {
    await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: go })
    await expect.poll(async () => (await page(id))?.url).toBe(go)
    await expect.poll(async () => (await page(id))?.loading).toBe(false)
    return JSON.parse(
      await run<string>('누구', 'JSON.stringify([sent[0], navigator.userAgentData?.mobile ?? null, seen])'),
    ) as [string, boolean | null, string]
  }
  const prefs = (identity: 'native' | 'clean') =>
    app.evaluate((_e, i) => globalThis.pitterBrowser.setPrefs({ identity: i }), identity)
  const [sent, mobile, seen] = await told(`${site.url}/ua?1`)
  expect([sent, mobile]).toEqual([seen, false])
  expect(sent).toMatch(/like Gecko\) Chrome\/\S+ Electron\/\S+ Safari/)
  const clean = sent.replace(/ Electron\/\S+/, '')
  const shop = site.url.replace('127.0.0.1', 'www.coupang.com')
  // 안전한 곳이 아니라 힌트는 없다.
  expect(await told(`${shop}/ua?1`)).toEqual([clean, null, clean])
  expect((await told(`${site.url}/ua?2`))[2]).toBe(sent)
  await act(id, { do: 'view', id: 'mobile-m' })
  const [phone, isPhone, phoneSeen] = await told(`${site.url}/ua?3`)
  expect(phone).toMatch(/iPhone.*CriOS/)
  expect([isPhone, phoneSeen]).toEqual([true, phone])
  await act(id, { do: 'view', id: null })
  await prefs('clean')
  expect(await told(`${site.url}/ua?4`)).toEqual([clean, false, clean])
  await prefs('native')
  expect((await told(`${site.url}/ua?5`))[0]).toBe(sent)
})

test('권한 물음이 페이지 위에 보인다', async () => {
  const id = await open(`${site.url}/?t=perm-bar`)
  await run('perm-bar', `void navigator.mediaDevices.getUserMedia({ video: true, audio: true }).catch(() => 0); 0`)
  const bar = win.getByRole('group', { name: /wants to$/ })
  await bar.waitFor()
  expect(await bar.innerText()).toMatch(/Use your microphone[\s\S]*Use your camera/)
  await win.waitForTimeout(700)
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, 'ask-permission.png') })
  await bar.getByRole('button', { name: 'Block' }).click()
  await bar.waitFor({ state: 'detached' })
  const saved = await app.evaluate(() => globalThis.pitterBrowser.sitePermissions())
  expect(saved).toContainEqual({ origin: site.url, answers: { camera: false, microphone: false } })
  // 뒤 시험이 같은 출처의 답을 본다.
  await app.evaluate(
    (_e, a) => {
      for (const kind of ['camera', 'microphone'])
        globalThis.pitterBrowser.permit({ origin: a.origin, kind, allow: null })
      globalThis.pitterBrowser.closePage(a.id)
    },
    { id, origin: site.url },
  )
})

test('화면 크기와 색 구성을 흉내 내고, 옮겨 가도 유지하다가 되돌린다', async () => {
  const id = await open(`${site.url}/tools`)
  const before = await info()
  const area = (await bounds('도구'))!
  await act(id, { do: 'view', id: 'mobile-m' })
  await act(id, { do: 'scheme', to: before[3] ? 'light' : 'dark' })
  await expect.poll(info).toEqual([375, 667, 2, !before[3], true])
  const small = (await bounds('도구'))!
  expect(small.width / small.height).toBeCloseTo(375 / 667, 1)
  expect(Math.abs(small.x + small.width / 2 - (area.x + area.width / 2))).toBeLessThanOrEqual(1)
  expect(await page(id)).toMatchObject({ view: 'mobile-m' })
  // 다른 출처로 가도 크기는 그대로이고, 색 구성은 사이트마다 기억한다.
  const go = (url: string) => app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url })
  await go(`${site.url.replace('127.0.0.1', 'localhost')}/tools?2`)
  await expect.poll(async () => (await page(id))?.url).toContain('localhost')
  await expect.poll(info).toEqual([375, 667, 2, before[3], true])
  await go(`${site.url}/tools?3`)
  await expect.poll(info).toEqual([375, 667, 2, !before[3], true])
  await act(id, { do: 'view', id: null })
  await act(id, { do: 'scheme', to: null })
  await expect.poll(info).toEqual(before)
  expect(await bounds('도구')).toEqual(area)
})

test('확대는 사이트마다 기억한다', async () => {
  const id = await open(`${site.url}/tools?zoom`)
  await press('도구', '=', [mod])
  await expect.poll(async () => (await page(id))?.zoom).toBe(110)
  await expect
    .poll(() =>
      app.evaluate(({ webContents }) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().endsWith('?zoom'))!
          .getZoomFactor(),
      ),
    )
    .toBeCloseTo(1.1)
  const other = await open(`${site.url}/?t=same-site`)
  expect((await page(other))?.zoom).toBe(110)
  await act(other, { do: 'zoom', to: 'reset' })
  expect((await page(id))?.zoom).toBeUndefined()
})

test('페이지를 보며 ⌘F를 누르면 찾기가 열려 초점을 받는다', async () => {
  await open(`${site.url}/?t=find-key`)
  await press('find-key', 'F', [mod])
  const input = win.locator('[data-active-pane] [role=search] input')
  await input.waitFor()
  await expect.poll(() => input.evaluate((e) => e === document.activeElement)).toBe(true)
  await input.press('Escape')
  await expect.poll(() => win.locator('[role=search]').count()).toBe(0)
})

test('적은 말은 고른 사이트에서 찾고, 방문한 곳은 기록에서 고른다', async () => {
  const id = await open(`${site.url}/?t=history-one`)
  const address = win.locator('[data-active-pane] form input')
  await address.fill('history-one')
  // 맨 위는 검색이고 그 아래가 방문 기록이다.
  const visited = win.locator('[role=option]').nth(1)
  await visited.waitFor()
  expect(await visited.innerText()).toContain('history-one')
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/?t=elsewhere` })
  await expect.poll(async () => (await page(id))?.title).toBe('elsewhere')
  await address.fill('history-one')
  await visited.click()
  await expect.poll(async () => (await page(id))?.title).toBe('history-one')
})

test('받은 파일이 목록에 남고, 받는 중인 것은 취소한다', async () => {
  const id = await open(`${site.url}/?t=downloads`)
  const files = () => app.evaluate(() => globalThis.pitterBrowser.snapshot().downloads ?? [])
  await run('downloads', "location.href = '/file'")
  await expect.poll(files).toMatchObject([{ name: 'note.txt', state: 'done' }])
  expect(readFileSync(join(dir, 'note.txt'), 'utf8')).toBe('내용')
  await run('downloads', "location.href = '/slow-file'")
  await expect.poll(async () => (await files())[1]?.received ?? 0).toBeGreaterThan(0)
  await app.evaluate((_e, d) => globalThis.pitterBrowser.download(d, 'cancel'), (await files())[1]!.id)
  await expect.poll(async () => (await files())[1]?.state).toBe('cancelled')
  await expect.poll(() => site.open()).toBe(0)
  expect((await page(id))?.title).toBe('downloads')
})

test('누르지 않고 연 창은 막고 알린다', async () => {
  const id = await open(`${site.url}/?t=popups`)
  await app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .find((w) => w.getTitle() === 'popups')!
      .executeJavaScript("void window.open('/?t=ad')"),
  )
  await expect.poll(async () => (await page(id))?.blocked).toBe(`${site.url}/?t=ad`)
  await win.getByRole('button', { name: 'Open', exact: true }).click()
  await expect
    .poll(() => app.evaluate(() => globalThis.pitterBrowser.snapshot().pages.map((p) => p.title)))
    .toContain('ad')
})

test('요소 고르기가 끝나도 흉내 낸 화면이 남는다', async () => {
  const id = await open(`${site.url}/tools?pick`)
  await act(id, { do: 'view', id: 'tablet' })
  await expect.poll(async () => (await info())[0]).toBe(768)
  await win.getByRole('button', { name: /element|요소/i }).click()
  await new Promise((r) => setTimeout(r, 300))
  await win.getByRole('button', { name: /element|요소/i }).click()
  await new Promise((r) => setTimeout(r, 300))
  await expect.poll(async () => (await info())[0]).toBe(768)
  await act(id, { do: 'view', id: null })
})

test('개발자 도구를 따로 연 창으로 열고 닫는다', async () => {
  const id = await open(`${site.url}/?t=devtools`)
  // 진짜 창을 띄우면 닫히는 순간 들어온 마우스에 Electron이 죽을 때가 있어, 부른 것만 적는다.
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'devtools')!
    const calls: unknown[] = []
    Object.assign(globalThis, { devtools: calls })
    wc.openDevTools = (o) => void calls.push(o)
    wc.closeDevTools = () => void (calls.push('닫기'), wc.emit('devtools-closed'))
  })
  await act(id, { do: 'devtools', to: 'window' })
  await act(id, { do: 'devtools', to: 'close' })
  expect(await app.evaluate(() => (globalThis as unknown as { devtools: unknown[] }).devtools)).toEqual([
    { mode: 'detach' },
    '닫기',
  ])
})

test('영상처럼 전체 화면을 요청하면 허용하고, 화면이 창을 채웠다가 돌아온다', async () => {
  const id = await open(`${site.url}/tools?full`)
  await run('도구', `void (document.title = '영상')`)
  await expect.poll(async () => (await page(id))?.title).toBe('영상')
  const allowed = await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === '영상')!
    const { asked } = globalThis as unknown as {
      asked: (wc: Electron.WebContents, p: string, done: (ok: boolean) => void, d: object) => void
    }
    return new Promise<boolean>((r) => asked(wc, 'fullscreen', r, { requestingUrl: wc.getURL() }))
  })
  expect(allowed).toBe(true)
  const tell = (name: string) =>
    app.evaluate(({ webContents }, n) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === '영상')!
      ;(wc as unknown as NodeJS.EventEmitter).emit(n)
    }, name)
  const before = await bounds('영상')
  const [width, height] = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getContentSize())
  expect(before).not.toEqual({ x: 0, y: 0, width, height })
  await tell('enter-html-full-screen')
  expect(await bounds('영상')).toEqual({ x: 0, y: 0, width, height })
  await tell('leave-html-full-screen')
  expect(await bounds('영상')).toEqual(before)
})

test('이 컴퓨터의 자체 서명 서버는 믿기로 하면 열린다', async () => {
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')]
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '2',
      '-subj',
      '/CN=localhost',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  secure = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (_q, r) =>
    r.writeHead(200, { 'content-type': 'text/html' }).end('<title>secure</title>'),
  )
  await new Promise<void>((r) => secure!.listen(0, '127.0.0.1', r))
  const id = await open(`https://localhost:${(secure.address() as AddressInfo).port}/`)
  expect(await page(id)).toMatchObject({ trustable: true, error: { text: expect.stringMatching(/^ERR_CERT/) } })
  await act(id, { do: 'trust' })
  await expect.poll(async () => (await page(id))?.title).toBe('secure')
  expect(await page(id)).not.toHaveProperty('trustable')
}, 20_000)

/** 제목으로 페이지를 찾으므로 같은 페이지를 남기지 않는다. */
const shut = (id: string) =>
  app.evaluate((_e, i) => {
    if (globalThis.pitterBrowser.myPage(i)) globalThis.pitterBrowser.closePage(i)
  }, id)
const ask = () => win.locator('[data-active-pane] .browser-ask')
const say = (code: string) => run<unknown>('묻는 곳', code)

test('alert·confirm·prompt는 페이지 위에 뜨고, 취소한 뒤 거듭 띄우는 창은 다시 누를 때까지 막는다', async ({
  onTestFinished,
}) => {
  const id = await open(`${site.url}/ask`)
  onTestFinished(() => shut(id))
  const typed = say(`prompt('이름은?', '기본')`)
  await ask().waitFor()
  expect(await ask().innerText()).toContain('이름은?')
  expect(await ask().locator('input').inputValue()).toBe('기본')
  await ask().locator('input').fill('파이')
  await ask().locator('input').press('Enter')
  expect(await typed).toBe('파이')
  const yes = say(`confirm('할까요?')`)
  await ask().getByRole('button', { name: 'OK' }).click()
  expect(await yes).toBe(true)
  // 페이지에 든 다른 사이트의 창에는 그 사이트의 이름을 보인다.
  const inner = say(
    `new Promise((r) => { addEventListener('message', (e) => r(e.data), { once: true }); frames[0].postMessage(1, '*') })`,
  )
  // 앞의 창이 치워지고 새 창이 뜨기를 기다린다.
  await ask().filter({ hasText: 'localhost:' }).waitFor()
  await ask().getByRole('button', { name: 'Cancel' }).click()
  expect(await inner).toBe(false)
  expect(await say(`confirm('또?')`)).toBe(false)
  await press('묻는 곳', 'a', [])
  const again = say(`alert('다시')`)
  await ask().getByRole('button', { name: 'OK' }).click()
  await again
  // 창이 떠 있을 때 탭을 닫아도 남는 것이 없다.
  void say(`alert('닫기')`).catch(() => {})
  await ask().filter({ hasText: '닫기' }).waitFor()
  await app.evaluate((_e, i) => globalThis.pitterBrowser.closePage(i), id)
  await expect.poll(() => ask().count()).toBe(0)
})

test('비밀번호를 묻는 사이트에 적은 것으로 들어가고, 틀리면 다시 묻는다', async () => {
  const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, `${site.url}/secret`)
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await ask().waitFor()
  await ask().getByLabel('Username').fill('kim')
  await ask().getByLabel('Password').fill('틀림')
  await ask().getByRole('button', { name: 'Sign in' }).click()
  await ask().getByRole('alert').waitFor()
  await ask().getByLabel('Username').fill('kim')
  await ask().getByLabel('Password').fill('열쇠')
  await ask().getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(async () => (await page(id))?.title).toBe('비밀')
  // 화면에 보내는 상태에 비밀번호가 남지 않는다.
  expect(JSON.stringify(await page(id))).not.toContain('열쇠')
})

test('아이콘과 올린 링크의 주소를 보이고, 휠로 확대하고, 너비에 맞춘다', async ({ onTestFinished }) => {
  const id = await open(`${site.url}/ask`)
  onTestFinished(() => shut(id))
  await expect.poll(async () => (await page(id))?.icon).toBe(`${site.url}/icon.svg`)
  await win.locator(`[data-tab="browser-${id}"] img[src^="blob:"]`).waitFor()
  const mouse = (e: object) =>
    app.evaluate(({ webContents }, ev) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === '묻는 곳')!
      wc.sendInputEvent(ev as Electron.MouseInputEvent)
    }, e)
  await mouse({ type: 'mouseMove', x: 50, y: 30 })
  await expect.poll(() => win.locator('[data-active-pane] [data-link]').innerText()).toBe(`${site.url}/?t=linked`)
  await mouse({ type: 'mouseMove', x: 50, y: 300 })
  await expect.poll(() => win.locator('[data-active-pane] [data-link]').count()).toBe(0)
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === '묻는 곳')!
    const emitter = wc as unknown as NodeJS.EventEmitter
    const send = (deltaY: number, modifiers: string[]) =>
      emitter.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseWheel', deltaY, modifiers })
    send(-10, [])
    // 한 번 굴린 휠은 한 단계만 바꾼다.
    for (let i = 0; i < 5; i++) send(-10, ['control'])
  })
  await expect.poll(async () => (await page(id))?.zoom).toBe(110)
  await act(id, { do: 'zoom', to: 'reset' })
  const wide = () => say('document.scrollingElement.scrollWidth - innerWidth') as Promise<number>
  await expect.poll(wide).toBeGreaterThan(1000)
  await act(id, { do: 'fit', on: true })
  await expect.poll(wide).toBeLessThan(30)
  // 다시 읽어도 그대로다.
  await app.evaluate((_e, i) => globalThis.pitterBrowser.reload(i), id)
  await expect.poll(async () => (await page(id))?.loading).toBe(false)
  await expect.poll(wide).toBeLessThan(30)
  await act(id, { do: 'fit', on: false })
  await expect.poll(wide).toBeGreaterThan(1000)
})

test('소리를 내는 탭을 표시하고 끈다', async ({ onTestFinished }) => {
  const id = await open(`${site.url}/ask`)
  onTestFinished(() => shut(id))
  // 시험이 스피커를 울리지 않게 먼저 끈 채로 확인한다.
  await act(id, { do: 'mute', on: true })
  expect(await page(id)).toMatchObject({ muted: true })
  await say('void beep()')
  await expect.poll(async () => (await page(id))?.audible, { timeout: 10_000 }).toBe(true)
  await win.locator(`[data-tab="browser-${id}"]`).getByRole('img', { name: 'Unmute tab' }).waitFor()
  await say('void hush()')
  await expect.poll(async () => (await page(id))?.audible, { timeout: 10_000 }).toBeUndefined()
})

test('사이트의 쿠키와 저장한 것을 지운다', async () => {
  const id = await open(`${site.url}/login?as=park`)
  const go = (url: string) => app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url })
  await go(`${site.url}/me`)
  await expect.poll(async () => (await page(id))?.title).toBe('park park')
  await act(id, { do: 'forgetSite' })
  await expect.poll(async () => (await page(id))?.title).toBe('없음 없음')
  await go(`${site.url}/login?as=lee`)
  await expect.poll(async () => (await page(id))?.title).toBe('login')
  await go(`${site.url}/me`)
  await expect.poll(async () => (await page(id))?.title).toBe('lee lee')
  await app.evaluate(() => globalThis.pitterBrowser.clearData())
  await expect.poll(async () => (await page(id))?.title).toBe('없음 없음')
})

test('권한의 답을 사이트 설정에서 보고 바꾼다', async ({ onTestFinished }) => {
  const id = await open(`${site.url}/ask`)
  onTestFinished(() => shut(id))
  const { origin } = new URL(site.url)
  await app.evaluate(
    (_e, o) => globalThis.pitterBrowser.permit({ origin: o, kind: 'geolocation', allow: false }),
    origin,
  )
  await win.locator('[data-active-pane]').getByRole('button', { name: 'Browser menu' }).click()
  await win.getByRole('menuitem', { name: 'Site permissions' }).click()
  const location = win.getByLabel(`${origin} Location`)
  expect(await location.inputValue()).toBe('false')
  await location.selectOption('true')
  await expect
    .poll(() => app.evaluate(() => globalThis.pitterBrowser.sitePermissions()))
    .toContainEqual({ origin, answers: { geolocation: true } })
  await win.keyboard.press('Escape')
  await expect
    .poll(() => say(`navigator.permissions.query({ name: 'geolocation' }).then((x) => x.state)`))
    .toBe('granted')
  await app.evaluate(
    (_e, o) => globalThis.pitterBrowser.permit({ origin: o, kind: 'geolocation', allow: null }),
    origin,
  )
  expect((await page(id))?.title).toBe('묻는 곳')
})

test('개발자 도구를 칸 안에 붙이고, 옮기고, 따로 창으로 떼고, 다시 붙인다', async () => {
  const id = await open(`${site.url}/tools?dev`)
  const whole = (await bounds('도구'))!
  /** 창에 놓인 개발자 도구의 자리. */
  const tools = () =>
    app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows())
        for (const v of w.contentView.children) {
          const wc = (v as Electron.WebContentsView).webContents
          if (wc?.getURL().startsWith('devtools://')) return v.getBounds()
        }
      return null
    })
  await press('도구', 'i', ['meta', 'alt'])
  await expect.poll(async () => (await page(id))?.devtools).toBe(true)
  await expect.poll(async () => (await tools())?.height ?? 0).toBeGreaterThan(50)
  const below = (await tools())!
  expect(below.y).toBeGreaterThan((await bounds('도구'))!.y)
  expect((await bounds('도구'))!.height).toBeLessThan(whole.height)
  // 화면이 비어 있지 않고 실제로 페이지에 붙었다.
  await expect
    .poll(
      () =>
        app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith('devtools://'))!
            .executeJavaScript('document.body.childElementCount'),
        ),
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0)
  await win.getByRole('button', { name: 'Dock to right' }).click()
  await expect.poll(async () => (await tools())!.x).toBeGreaterThan(below.x)
  // 진짜 창은 띄우지 않는다(위 시험과 같은 이유).
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === '도구')!
    const real = wc.openDevTools.bind(wc)
    wc.openDevTools = (o) => (o?.mode === 'detach' ? undefined : real(o))
    wc.closeDevTools = () => void wc.emit('devtools-closed')
  })
  await win.getByRole('button', { name: 'Open in separate window' }).click()
  await expect.poll(async () => (await page(id))?.devtools).toBeUndefined()
  await expect.poll(tools).toBeNull()
  await expect.poll(() => bounds('도구')).toEqual(whole)
  await act(id, { do: 'devtools', to: 'dock' })
  await expect.poll(async () => (await tools())?.width ?? 0).toBeGreaterThan(50)
  await win.getByRole('button', { name: 'Close developer tools' }).click()
  await expect.poll(tools).toBeNull()
  await shut(id)
}, 40_000)

test('화면에 그려 메모로 남기고, 고른 글이 없는 ⌘C는 요소 복사로 받는다', async () => {
  const id = await open(`${site.url}/?t=draw`)
  const pane = win.locator('[data-active-pane]')
  await pane.getByRole('button', { name: 'Draw on the page' }).click()
  const canvas = pane.locator('.browser-draw canvas')
  await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0).toBeGreaterThan(100)
  // 그리는 동안에는 페이지를 떼야 화면이 누름을 받는다.
  await expect.poll(() => bounds('draw')).toBeUndefined()
  const b = (await canvas.boundingBox())!
  await win.mouse.move(b.x + 40, b.y + 40)
  await win.mouse.down()
  await win.mouse.move(b.x + 160, b.y + 120, { steps: 5 })
  await win.mouse.up()
  await pane.getByRole('button', { name: 'Add note' }).click()
  const image = win.getByRole('dialog').locator('img')
  // 빨간 펜이 그림에 남았다.
  const red = await image.evaluate(async (el: HTMLImageElement) => {
    await el.decode()
    const c = document.createElement('canvas')
    c.width = el.naturalWidth
    c.height = el.naturalHeight
    const x = c.getContext('2d')!
    x.drawImage(el, 0, 0)
    const { data } = x.getImageData(0, 0, c.width, c.height)
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i]! > 200 && data[i + 1]! < 90 && data[i + 2]! < 90) n++
    return n
  })
  expect(red).toBeGreaterThan(200)
  await win.keyboard.press('Escape')
  await expect.poll(() => bounds('draw')).toBeTruthy()
  const hint = pane.getByText(/element to copy/)
  await run('draw', 'getSelection().selectAllChildren(document.body)')
  await press('draw', 'c', [mod])
  await new Promise((r) => setTimeout(r, 300))
  expect(await hint.count()).toBe(0)
  await run('draw', 'getSelection().removeAllRanges()')
  await press('draw', 'c', [mod])
  await hint.waitFor()
  await win.keyboard.press('Escape')
  await shut(id)
}, 40_000)

test('오래 보지 않은 탭은 내렸다가 앞뒤 기록까지 되살리고, 적던 탭은 두지 않는다', async () => {
  const tick = (m: number) => app.evaluate((_e, n) => globalThis.pitterBrowserHost.tick(n), m)
  const id = await open(`${site.url}/?t=rest1`)
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/tools?rest` })
  await expect.poll(async () => (await page(id))?.title).toBe('도구')
  const typed = await open(`${site.url}/?t=typed`)
  await run(
    'typed',
    "document.body.insertAdjacentHTML('beforeend', '<input id=q>'); document.querySelector('#q').value = '적던 글'",
  )
  const seen = await open(`${site.url}/?t=seen`)
  // Playwright가 붙으면 모든 페이지가 녹화되는 것으로 보인다. 녹화 중인 탭은 내리지 않는다.
  await app.evaluate(({ webContents }) => {
    for (const w of webContents.getAllWebContents()) w.isBeingCaptured = () => false
  })
  await tick(239)
  expect((await page(id))?.sleeping).toBeUndefined()
  await tick(1)
  expect(await page(id)).toMatchObject({ sleeping: true, title: '도구' })
  expect((await page(typed))?.sleeping).toBeUndefined()
  expect((await page(seen))?.sleeping).toBeUndefined()
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await expect.poll(() => page(id)).toMatchObject({ title: '도구', canGoBack: true, loading: false })
  expect((await page(id))?.sleeping).toBeUndefined()
  await app.evaluate((_e, i) => globalThis.pitterBrowser.back(i), id)
  await expect.poll(async () => (await page(id))?.title).toBe('rest1')
  for (const x of [id, typed, seen]) await shut(x)
}, 40_000)

test.runIf(process.platform === 'darwin')(
  '두 손가락으로 밀면 뒤로 가고, 조금 밀거나 옆으로 움직이는 것 위면 가지 않는다',
  async () => {
    const id = await open(`${site.url}/?t=swipe-a`)
    await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/?t=swipe-b` })
    await expect.poll(async () => (await page(id))?.title).toBe('swipe-b')
    // 손가락은 흉내 낼 수 없어 트랙패드 알림을 따로 보낸다. 넣은 휠은 하나마다 스크롤이 끝나므로,
    // 그 알림은 거르고 실제처럼 처음과 끝에 한 번씩만 알린다.
    const swipe = (steps: number[], lift = true) =>
      app.evaluate(
        async ({ webContents, systemPreferences }, a) => {
          systemPreferences.isSwipeTrackingFromScrollEventsEnabled = () => true
          const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'swipe-b')!
          const rest = (ms: number) => new Promise((r) => setTimeout(r, ms))
          const emit = Object.getPrototypeOf(wc).emit as (name: string, ...args: unknown[]) => boolean
          const scroll = (type: string) => emit.call(wc, 'input-event', {}, { type })
          wc.emit = (name: string | symbol, ...args: unknown[]) =>
            name === 'input-event' && String((args[1] as { type: string }).type).startsWith('gestureScroll')
              ? false
              : emit.call(wc, name as string, ...args)
          globalThis.pitterTrackpad('begin')
          scroll('gestureScrollBegin')
          for (const deltaX of a.steps) {
            wc.sendInputEvent({
              type: 'mouseWheel',
              x: 200,
              y: 200,
              deltaX,
              deltaY: 0,
              hasPreciseScrollingDeltas: true,
            })
            await rest(40)
          }
          if (a.lift) {
            globalThis.pitterTrackpad('lift')
            scroll('gestureScrollEnd')
          }
          await rest(300)
        },
        { steps, lift },
      )
    const arrow = () => run<boolean>('swipe-b', `!!document.querySelector('pitter-swipe')`)
    // 끄덕이는 정도로는 가지 않고 화살표도 사라진다.
    await swipe([20, 20, 20], false)
    expect(await arrow()).toBe(true)
    await app.evaluate(() => globalThis.pitterTrackpad('lift'))
    await expect.poll(arrow).toBe(false)
    expect((await page(id))?.title).toBe('swipe-b')
    // 옆으로 움직이는 것 위에서는 그것을 움직인다.
    await run(
      'swipe-b',
      `document.body.insertAdjacentHTML('afterbegin', '<div id=wide style="position:fixed;inset:0;overflow-x:auto"><p style="width:9000px;height:9px"></div>'); document.querySelector('#wide').scrollLeft = 4000`,
    )
    await swipe([60, 60, 60])
    expect((await page(id))?.title).toBe('swipe-b')
    await run('swipe-b', `document.querySelector('#wide').remove()`)
    await swipe([60, 60, 60], false)
    expect(await arrow()).toBe(true)
    await app.evaluate(() => globalThis.pitterTrackpad('lift'))
    await expect.poll(async () => (await page(id))?.title).toBe('swipe-a')
    await shut(id)
  },
  30_000,
)

test('방문한 주소의 나머지를 채워 Enter로 연다', async () => {
  const id = await open(`${site.url}/?t=typed-a`)
  const address = win.locator('[data-active-pane] form input')
  await address.click()
  await address.press('ControlOrMeta+a')
  const { host } = new URL(site.url)
  await address.pressSequentially(host.slice(0, 5), { delay: 30 })
  await expect.poll(() => address.inputValue()).toBe(host)
  await address.press('Enter')
  await expect.poll(async () => (await page(id))?.url).toBe(`${site.url}/`)
  await shut(id)
})

test('프로필마다 쿠키와 localStorage가 따로다', async () => {
  const id = await open(`${site.url}/?t=jar`)
  await run('jar', `document.cookie = 'who=me; max-age=600'; localStorage.setItem('who', 'me')`)
  const read = () => run<string>('jar', `document.cookie + '|' + localStorage.getItem('who')`)
  const other = await app.evaluate(() => globalThis.pitterBrowser.createProfile('다른 나').id)
  const move = async (to: string) => {
    await app.evaluate((_e, a) => globalThis.pitterBrowser.switchProfile(a.id, a.to), { id, to })
    await expect.poll(() => page(id), { timeout: 10_000 }).toMatchObject({ loading: false, title: 'jar' })
  }
  await move(other)
  expect(await read()).not.toContain('me')
  await win.locator('[data-active-pane] .browser-chip', { hasText: '다른 나' }).waitFor()
  // 관리 창까지 눌러서 연다.
  await win.locator('[data-active-pane]').getByRole('button', { name: 'Browser menu' }).click()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, 'profile-menu.png') })
  await win.getByRole('menuitem', { name: 'Manage profiles…' }).click()
  const manage = win.getByRole('dialog', { name: 'Browser profiles' })
  await manage.waitFor()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, 'profiles.png') })
  await win.keyboard.press('Escape')
  await manage.waitFor({ state: 'detached' })
  await run('jar', `localStorage.setItem('who', 'other')`)
  await move('default')
  expect(await read()).toContain('who=me')
  expect(await read()).toContain('|me')
  await move(other)
  expect(await read()).toContain('|other')
  await app.evaluate((_e, p) => globalThis.pitterBrowser.deleteProfile(p), other)
  expect(await page(id)).toBeUndefined()
}, 30_000)

test('쿠키 파일을 가져오면 고른 프로필의 페이지가 그 쿠키를 쓴다', async () => {
  const id = await open(`${site.url}/?t=import`)
  const fox = join(dir, 'data', 'home/Library/Application Support/Firefox/Profiles/x.default-release')
  mkdirSync(fox, { recursive: true })
  const db = new DatabaseSync(join(fox, 'cookies.sqlite'))
  db.exec('CREATE TABLE moz_cookies (name, value, host, path, expiry INTEGER, isSecure, isHttpOnly, sameSite)')
  const add = db.prepare("INSERT INTO moz_cookies VALUES (?, 'fox', ?, '/', ?, 0, 0, 1)")
  for (const host of ['127.0.0.1', '.github.com', '.example.com']) add.run('from', host, Date.now() / 1000 + 9999)
  db.close()
  await win.locator('[data-active-pane]').getByRole('button', { name: 'Browser menu' }).click()
  await win.getByRole('menuitem', { name: 'Import from another browser…' }).click()
  const box = win.getByRole('dialog', { name: 'Import from another browser' })
  // 시험 창은 실제 브라우저를 찾지 않고, 여기서 만든 가짜 Firefox만 본다.
  await box.getByRole('combobox', { name: 'Browser', exact: true }).waitFor()
  expect(await box.getByRole('combobox', { name: 'Browser', exact: true }).locator('option').allTextContents()).toEqual(
    ['Firefox'],
  )
  await box.getByLabel('Sites to import cookies for').selectOption('some')
  await box.getByRole('checkbox', { name: '127.0.0.1' }).check()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, 'import.png') })
  await box.getByRole('button', { name: 'Import', exact: true }).click()
  await box.getByText('Imported 1 cookies.', { exact: true }).waitFor()
  const cookies = [
    { domain: '127.0.0.1', name: 'got', value: '가져옴', path: '/', sameSite: 'lax' },
    { domain: '127.0.0.1', name: 'bad;', value: 'x' },
  ]
  await box
    .locator('input[type=file]')
    .setInputFiles({ name: 'c.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(cookies)) })
  await box.getByText('Imported 1 cookies. 1 could not be moved and were left out.').waitFor()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, 'import-file.png') })
  await win.keyboard.press('Escape')
  await box.waitFor({ state: 'detached' })
  await app.evaluate((_e, p) => globalThis.pitterBrowser.reload(p), id)
  await expect.poll(() => run<string>('import', 'document.cookie')).toContain('from=fox; got=가져옴')
}, 30_000)

// 마지막에 둔다. 앱을 끄는 afterAll이 제때 끝나는지로 확인한다.
test('로그인을 묻는 중에도 앱이 꺼진다', async () => {
  await app.evaluate(() => globalThis.pitterBrowser.clearData())
  const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, `${site.url}/secret?quit`)
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await ask().waitFor()
})

test('받아쓴 글은 고른 칸의 커서 자리에 넣고, 비밀번호 칸이나 고른 칸이 없으면 넣지 않는다', async () => {
  const id = await open(`${site.url}/?t=받아쓰기`)
  await run(
    '받아쓰기',
    `document.body.innerHTML = '<input id=a value="오늘은 좋다"><input id=p type=password><div id=e contenteditable><p>앞</p><p>뒤</p></div>' +
       '<iframe id=f1 srcdoc="<textarea id=t></textarea>"></iframe><iframe id=f2 srcdoc="<textarea id=t></textarea>"></iframe>'; 0`,
  )
  const say = (text: string) =>
    win.evaluate<boolean>(`window.pitter.browser.insertText(${JSON.stringify(id)}, ${JSON.stringify(text)})`)
  expect(await say('없음')).toBe(false)
  await run('받아쓰기', `a.focus(); a.setSelectionRange(3, 3); 0`)
  expect(await say('날씨가')).toBe(true)
  expect(await run('받아쓰기', 'a.value')).toBe('오늘은 날씨가 좋다')
  await run('받아쓰기', 'p.focus(); 0')
  expect(await say('비밀')).toBe(false)
  await run('받아쓰기', 'e.focus(); getSelection().collapse(e.lastChild.firstChild, 0); 0')
  expect(await say('말한 글')).toBe(true)
  expect(await run('받아쓰기', 'e.innerText.replace(/\\n+/g, "|")')).toBe('앞|말한 글 뒤')
  // 안쪽 프레임이 여럿이면 고른 프레임에 넣는다.
  await run(
    '받아쓰기',
    `f1.contentDocument.getElementById('t').focus(); f2.contentDocument.getElementById('t').focus(); 0`,
  )
  expect(await say('둘째')).toBe(true)
  expect(await run('받아쓰기', '[f1, f2].map((f) => f.contentDocument.getElementById("t").value).join("/")')).toBe(
    '/둘째',
  )
})
