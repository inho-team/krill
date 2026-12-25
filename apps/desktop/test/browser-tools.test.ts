import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { app, win, dir, site, page, open, act, run, press, mod, bounds, info, shut, ask } from './browser-tools-app.js'

let secure: Server | undefined
afterAll(() => {
  secure?.closeAllConnections()
  secure?.close()
})

// 내 탭의 도구를 빌드한 앱에서 확인한다. 앱은 browser-tools-app이 띄운다.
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
