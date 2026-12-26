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

// Checks the tools of my tabs in the built app. browser-tools-app launches the app.
test('goes back and forward, and find gives the count and position', async () => {
  const id = await open(`${site.url}/?t=first`)
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/tools` })
  await expect.poll(async () => (await page(id))?.title).toBe('Tools')
  await app.evaluate((_e, i) => globalThis.pitterBrowser.back(i), id)
  await expect.poll(() => page(id)).toMatchObject({ title: 'first', canGoForward: true })
  await act(id, { do: 'forward' })
  await expect.poll(() => page(id)).toMatchObject({ title: 'Tools', canGoForward: false, canGoBack: true })
  expect(await act(id, { do: 'find', text: 'apple' })).toEqual({ active: 1, total: 3 })
  expect(await act(id, { do: 'find', text: 'apple', next: true })).toEqual({ active: 2, total: 3 })
  expect(await act(id, { do: 'find', text: 'apple', next: true, back: true })).toEqual({ active: 1, total: 3 })
  expect(await act(id, { do: 'find', text: 'grape' })).toEqual({ active: 0, total: 0 })
  await act(id, { do: 'findEnd' })
})

test('browser info: drops the app name, reports as chosen, and adapts to mobile and to sites that block', async () => {
  const id = await open(`${site.url}/ua`)
  /** What the request said, and what the page read when the document opened. */
  const told = async (go: string) => {
    await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: go })
    await expect.poll(async () => (await page(id))?.url).toBe(go)
    await expect.poll(async () => (await page(id))?.loading).toBe(false)
    return JSON.parse(
      await run<string>('Who', 'JSON.stringify([sent[0], navigator.userAgentData?.mobile ?? null, seen])'),
    ) as [string, boolean | null, string]
  }
  const prefs = (identity: 'native' | 'clean') =>
    app.evaluate((_e, i) => globalThis.pitterBrowser.setPrefs({ identity: i }), identity)
  const [sent, mobile, seen] = await told(`${site.url}/ua?1`)
  expect([sent, mobile]).toEqual([seen, false])
  expect(sent).toMatch(/like Gecko\) Chrome\/\S+ Electron\/\S+ Safari/)
  const clean = sent.replace(/ Electron\/\S+/, '')
  const shop = site.url.replace('127.0.0.1', 'www.coupang.com')
  // Not a secure context, so there are no hints.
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

test('permission questions appear over the page', async () => {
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
  // A later test looks at the answer for the same origin.
  await app.evaluate(
    (_e, a) => {
      for (const kind of ['camera', 'microphone'])
        globalThis.pitterBrowser.permit({ origin: a.origin, kind, allow: null })
      globalThis.pitterBrowser.closePage(a.id)
    },
    { id, origin: site.url },
  )
})

test('emulates screen size and color scheme, keeps them across navigation, and restores them', async () => {
  const id = await open(`${site.url}/tools`)
  const before = await info()
  const area = (await bounds('Tools'))!
  await act(id, { do: 'view', id: 'mobile-m' })
  await act(id, { do: 'scheme', to: before[3] ? 'light' : 'dark' })
  await expect.poll(info).toEqual([375, 667, 2, !before[3], true])
  const small = (await bounds('Tools'))!
  expect(small.width / small.height).toBeCloseTo(375 / 667, 1)
  expect(Math.abs(small.x + small.width / 2 - (area.x + area.width / 2))).toBeLessThanOrEqual(1)
  expect(await page(id)).toMatchObject({ view: 'mobile-m' })
  // The size stays on another origin, and the color scheme is remembered per site.
  const go = (url: string) => app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url })
  await go(`${site.url.replace('127.0.0.1', 'localhost')}/tools?2`)
  await expect.poll(async () => (await page(id))?.url).toContain('localhost')
  await expect.poll(info).toEqual([375, 667, 2, before[3], true])
  await go(`${site.url}/tools?3`)
  await expect.poll(info).toEqual([375, 667, 2, !before[3], true])
  await act(id, { do: 'view', id: null })
  await act(id, { do: 'scheme', to: null })
  await expect.poll(info).toEqual(before)
  expect(await bounds('Tools')).toEqual(area)
})

test('zoom is remembered per site', async () => {
  const id = await open(`${site.url}/tools?zoom`)
  await press('Tools', '=', [mod])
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

test('⌘F while viewing a page opens find and focuses it', async () => {
  await open(`${site.url}/?t=find-key`)
  await press('find-key', 'F', [mod])
  const input = win.locator('[data-active-pane] [role=search] input')
  await input.waitFor()
  await expect.poll(() => input.evaluate((e) => e === document.activeElement)).toBe(true)
  await input.press('Escape')
  await expect.poll(() => win.locator('[role=search]').count()).toBe(0)
})

test('typed words are searched on the chosen site, and visited places are chosen from history', async () => {
  const id = await open(`${site.url}/?t=history-one`)
  const address = win.locator('[data-active-pane] form input')
  await address.fill('history-one')
  // Search comes first and the history follows.
  const visited = win.locator('[role=option]').nth(1)
  await visited.waitFor()
  expect(await visited.innerText()).toContain('history-one')
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/?t=elsewhere` })
  await expect.poll(async () => (await page(id))?.title).toBe('elsewhere')
  await address.fill('history-one')
  await visited.click()
  await expect.poll(async () => (await page(id))?.title).toBe('history-one')
})

test('downloaded files stay in the list, and one in progress can be cancelled', async () => {
  const id = await open(`${site.url}/?t=downloads`)
  const files = () => app.evaluate(() => globalThis.pitterBrowser.snapshot().downloads ?? [])
  await run('downloads', "location.href = '/file'")
  await expect.poll(files).toMatchObject([{ name: 'note.txt', state: 'done' }])
  expect(readFileSync(join(dir, 'note.txt'), 'utf8')).toBe('content')
  await run('downloads', "location.href = '/slow-file'")
  await expect.poll(async () => (await files())[1]?.received ?? 0).toBeGreaterThan(0)
  await app.evaluate((_e, d) => globalThis.pitterBrowser.download(d, 'cancel'), (await files())[1]!.id)
  await expect.poll(async () => (await files())[1]?.state).toBe('cancelled')
  await expect.poll(() => site.open()).toBe(0)
  expect((await page(id))?.title).toBe('downloads')
})

test('blocks and reports windows opened without a press', async () => {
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

test('the emulated screen remains after picking an element', async () => {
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

test('opens and closes developer tools in a separate window', async () => {
  const id = await open(`${site.url}/?t=devtools`)
  // With a real window, a mouse event arriving as it closes can crash Electron, so only record the calls.
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'devtools')!
    const calls: unknown[] = []
    Object.assign(globalThis, { devtools: calls })
    wc.openDevTools = (o) => void calls.push(o)
    wc.closeDevTools = () => void (calls.push('close'), wc.emit('devtools-closed'))
  })
  await act(id, { do: 'devtools', to: 'window' })
  await act(id, { do: 'devtools', to: 'close' })
  expect(await app.evaluate(() => (globalThis as unknown as { devtools: unknown[] }).devtools)).toEqual([
    { mode: 'detach' },
    'close',
  ])
})

test('allows full screen for a video, fills the window, and returns', async () => {
  const id = await open(`${site.url}/tools?full`)
  await run('Tools', `void (document.title = 'Video')`)
  await expect.poll(async () => (await page(id))?.title).toBe('Video')
  const allowed = await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'Video')!
    const { asked } = globalThis as unknown as {
      asked: (wc: Electron.WebContents, p: string, done: (ok: boolean) => void, d: object) => void
    }
    return new Promise<boolean>((r) => asked(wc, 'fullscreen', r, { requestingUrl: wc.getURL() }))
  })
  expect(allowed).toBe(true)
  const tell = (name: string) =>
    app.evaluate(({ webContents }, n) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'Video')!
      ;(wc as unknown as NodeJS.EventEmitter).emit(n)
    }, name)
  const before = await bounds('Video')
  const [width, height] = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getContentSize())
  expect(before).not.toEqual({ x: 0, y: 0, width, height })
  await tell('enter-html-full-screen')
  expect(await bounds('Video')).toEqual({ x: 0, y: 0, width, height })
  await tell('leave-html-full-screen')
  expect(await bounds('Video')).toEqual(before)
})

test('a self-signed server on this computer opens once trusted', async () => {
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

const say = (code: string) => run<unknown>('Asks', code)

test('alert, confirm and prompt appear over the page, and repeats after cancelling wait for a press', async ({
  onTestFinished,
}) => {
  const id = await open(`${site.url}/ask`)
  onTestFinished(() => shut(id))
  const typed = say(`prompt('Your name?', 'default')`)
  await ask().waitFor()
  expect(await ask().innerText()).toContain('Your name?')
  expect(await ask().locator('input').inputValue()).toBe('default')
  await ask().locator('input').fill('pie')
  await ask().locator('input').press('Enter')
  expect(await typed).toBe('pie')
  const yes = say(`confirm('Shall we?')`)
  await ask().getByRole('button', { name: 'OK' }).click()
  expect(await yes).toBe(true)
  // A dialog of another site embedded in the page shows that site's name.
  const inner = say(
    `new Promise((r) => { addEventListener('message', (e) => r(e.data), { once: true }); frames[0].postMessage(1, '*') })`,
  )
  // Wait until the previous dialog is cleared and the new one appears.
  await ask().filter({ hasText: 'localhost:' }).waitFor()
  await ask().getByRole('button', { name: 'Cancel' }).click()
  expect(await inner).toBe(false)
  expect(await say(`confirm('Again?')`)).toBe(false)
  await press('Asks', 'a', [])
  const again = say(`alert('once more')`)
  await ask().getByRole('button', { name: 'OK' }).click()
  await again
  // Closing the tab while a dialog is open leaves nothing behind.
  void say(`alert('closing')`).catch(() => {})
  await ask().filter({ hasText: 'closing' }).waitFor()
  await app.evaluate((_e, i) => globalThis.pitterBrowser.closePage(i), id)
  await expect.poll(() => ask().count()).toBe(0)
})

test('enters a site that asks for a password with what was typed, and asks again if wrong', async () => {
  const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, `${site.url}/secret`)
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await ask().waitFor()
  await ask().getByLabel('Username').fill('kim')
  await ask().getByLabel('Password').fill('wrong')
  await ask().getByRole('button', { name: 'Sign in' }).click()
  await ask().getByRole('alert').waitFor()
  await ask().getByLabel('Username').fill('kim')
  await ask().getByLabel('Password').fill('열쇠')
  await ask().getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(async () => (await page(id))?.title).toBe('Secret')
  // The password does not stay in the state sent to the screen.
  expect(JSON.stringify(await page(id))).not.toContain('열쇠')
})

test('shows the icon and the address of the hovered link, zooms with the wheel, and fits to width', async ({
  onTestFinished,
}) => {
  const id = await open(`${site.url}/ask`)
  onTestFinished(() => shut(id))
  await expect.poll(async () => (await page(id))?.icon).toBe(`${site.url}/icon.svg`)
  await win.locator(`[data-tab="browser-${id}"] img[src^="blob:"]`).waitFor()
  const mouse = (e: object) =>
    app.evaluate(({ webContents }, ev) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'Asks')!
      wc.sendInputEvent(ev as Electron.MouseInputEvent)
    }, e)
  await mouse({ type: 'mouseMove', x: 50, y: 30 })
  await expect.poll(() => win.locator('[data-active-pane] [data-link]').innerText()).toBe(`${site.url}/?t=linked`)
  await mouse({ type: 'mouseMove', x: 50, y: 300 })
  await expect.poll(() => win.locator('[data-active-pane] [data-link]').count()).toBe(0)
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'Asks')!
    const emitter = wc as unknown as NodeJS.EventEmitter
    const send = (deltaY: number, modifiers: string[]) =>
      emitter.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseWheel', deltaY, modifiers })
    send(-10, [])
    // One turn of the wheel changes only one step.
    for (let i = 0; i < 5; i++) send(-10, ['control'])
  })
  await expect.poll(async () => (await page(id))?.zoom).toBe(110)
  await act(id, { do: 'zoom', to: 'reset' })
  const wide = () => say('document.scrollingElement.scrollWidth - innerWidth') as Promise<number>
  await expect.poll(wide).toBeGreaterThan(1000)
  await act(id, { do: 'fit', on: true })
  await expect.poll(wide).toBeLessThan(30)
  // It stays the same after a reload.
  await app.evaluate((_e, i) => globalThis.pitterBrowser.reload(i), id)
  await expect.poll(async () => (await page(id))?.loading).toBe(false)
  await expect.poll(wide).toBeLessThan(30)
  await act(id, { do: 'fit', on: false })
  await expect.poll(wide).toBeGreaterThan(1000)
})

test('marks a tab that plays sound and mutes it', async ({ onTestFinished }) => {
  const id = await open(`${site.url}/ask`)
  onTestFinished(() => shut(id))
  // Mute it first so the test does not play through the speakers.
  await act(id, { do: 'mute', on: true })
  expect(await page(id)).toMatchObject({ muted: true })
  await say('void beep()')
  await expect.poll(async () => (await page(id))?.audible, { timeout: 10_000 }).toBe(true)
  await win.locator(`[data-tab="browser-${id}"]`).getByRole('img', { name: 'Unmute tab' }).waitFor()
  await say('void hush()')
  await expect.poll(async () => (await page(id))?.audible, { timeout: 10_000 }).toBeUndefined()
})

test('deletes the cookies and stored data of a site', async () => {
  const id = await open(`${site.url}/login?as=park`)
  const go = (url: string) => app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url })
  await go(`${site.url}/me`)
  await expect.poll(async () => (await page(id))?.title).toBe('park park')
  await act(id, { do: 'forgetSite' })
  await expect.poll(async () => (await page(id))?.title).toBe('none none')
  await go(`${site.url}/login?as=lee`)
  await expect.poll(async () => (await page(id))?.title).toBe('login')
  await go(`${site.url}/me`)
  await expect.poll(async () => (await page(id))?.title).toBe('lee lee')
  await app.evaluate(() => globalThis.pitterBrowser.clearData())
  await expect.poll(async () => (await page(id))?.title).toBe('none none')
})

test('shows and changes permission answers in the site settings', async ({ onTestFinished }) => {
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
  expect((await page(id))?.title).toBe('Asks')
})
