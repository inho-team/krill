import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { app, win, dir, site, page, open, act, run, press, mod, bounds, shut, ask } from './browser-tools-app.js'

// Checks the tools of my tabs in the built app. browser-tools-app launches the app.
test('docks developer tools in the pane, moves them, opens them in a window, and docks them again', async () => {
  const id = await open(`${site.url}/tools?dev`)
  const whole = (await bounds('Tools'))!
  /** Bounds of the developer tools placed in the window. */
  const tools = () =>
    app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows())
        for (const v of w.contentView.children) {
          const wc = (v as Electron.WebContentsView).webContents
          if (wc?.getURL().startsWith('devtools://')) return v.getBounds()
        }
      return null
    })
  await press('Tools', 'i', ['meta', 'alt'])
  await expect.poll(async () => (await page(id))?.devtools).toBe(true)
  await expect.poll(async () => (await tools())?.height ?? 0).toBeGreaterThan(50)
  const below = (await tools())!
  expect(below.y).toBeGreaterThan((await bounds('Tools'))!.y)
  expect((await bounds('Tools'))!.height).toBeLessThan(whole.height)
  // The view is not blank and is really attached to the page.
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
  // Do not show a real window (for the same reason as the test above).
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'Tools')!
    const real = wc.openDevTools.bind(wc)
    wc.openDevTools = (o) => (o?.mode === 'detach' ? undefined : real(o))
    wc.closeDevTools = () => void wc.emit('devtools-closed')
  })
  await win.getByRole('button', { name: 'Open in separate window' }).click()
  await expect.poll(async () => (await page(id))?.devtools).toBeUndefined()
  await expect.poll(tools).toBeNull()
  await expect.poll(() => bounds('Tools')).toEqual(whole)
  await act(id, { do: 'devtools', to: 'dock' })
  await expect.poll(async () => (await tools())?.width ?? 0).toBeGreaterThan(50)
  await win.getByRole('button', { name: 'Close developer tools' }).click()
  await expect.poll(tools).toBeNull()
  await shut(id)
}, 40_000)

test('draws on the screen to leave a note, and ⌘C without selected text copies an element', async () => {
  const id = await open(`${site.url}/?t=draw`)
  const pane = win.locator('[data-active-pane]')
  await pane.getByRole('button', { name: 'Draw on the page' }).click()
  const canvas = pane.locator('.browser-draw canvas')
  await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0).toBeGreaterThan(100)
  // While drawing, the page must be detached for the screen to receive presses.
  await expect.poll(() => bounds('draw')).toBeUndefined()
  const b = (await canvas.boundingBox())!
  await win.mouse.move(b.x + 40, b.y + 40)
  await win.mouse.down()
  await win.mouse.move(b.x + 160, b.y + 120, { steps: 5 })
  await win.mouse.up()
  await pane.getByRole('button', { name: 'Add note' }).click()
  const image = win.getByRole('dialog').locator('img')
  // The red pen is in the image.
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

test('unloads tabs not viewed for long, restores their history, and keeps tabs with half-typed text', async () => {
  const tick = (m: number) => app.evaluate((_e, n) => globalThis.pitterBrowserHost.tick(n), m)
  const id = await open(`${site.url}/?t=rest1`)
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/tools?rest` })
  await expect.poll(async () => (await page(id))?.title).toBe('Tools')
  const typed = await open(`${site.url}/?t=typed`)
  await run(
    'typed',
    "document.body.insertAdjacentHTML('beforeend', '<input id=q>'); document.querySelector('#q').value = 'half-typed text'",
  )
  const seen = await open(`${site.url}/?t=seen`)
  // With Playwright attached, every page looks like it is being captured. Captured tabs are not unloaded.
  await app.evaluate(({ webContents }) => {
    for (const w of webContents.getAllWebContents()) w.isBeingCaptured = () => false
  })
  await tick(239)
  expect((await page(id))?.sleeping).toBeUndefined()
  await tick(1)
  expect(await page(id)).toMatchObject({ sleeping: true, title: 'Tools' })
  expect((await page(typed))?.sleeping).toBeUndefined()
  expect((await page(seen))?.sleeping).toBeUndefined()
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await expect.poll(() => page(id)).toMatchObject({ title: 'Tools', canGoBack: true, loading: false })
  expect((await page(id))?.sleeping).toBeUndefined()
  await app.evaluate((_e, i) => globalThis.pitterBrowser.back(i), id)
  await expect.poll(async () => (await page(id))?.title).toBe('rest1')
  for (const x of [id, typed, seen]) await shut(x)
}, 40_000)

test.runIf(process.platform === 'darwin')(
  'a two-finger swipe goes back, but not a small one or one over something that scrolls sideways',
  async () => {
    const id = await open(`${site.url}/?t=swipe-a`)
    await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/?t=swipe-b` })
    await expect.poll(async () => (await page(id))?.title).toBe('swipe-b')
    // Fingers cannot be emulated, so trackpad events are sent separately. Each injected wheel ends its own scroll,
    // so those events are filtered out and only one start and one end are reported, as in real use.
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
    // A small nudge does not navigate, and the arrow disappears.
    await swipe([20, 20, 20], false)
    expect(await arrow()).toBe(true)
    await app.evaluate(() => globalThis.pitterTrackpad('lift'))
    await expect.poll(arrow).toBe(false)
    expect((await page(id))?.title).toBe('swipe-b')
    // Over something that scrolls sideways, that is what moves.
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

test('completes the rest of a visited address and opens it with Enter', async () => {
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

test('each profile has its own cookies and localStorage', async () => {
  const id = await open(`${site.url}/?t=jar`)
  await run('jar', `document.cookie = 'who=me; max-age=600'; localStorage.setItem('who', 'me')`)
  const read = () => run<string>('jar', `document.cookie + '|' + localStorage.getItem('who')`)
  const other = await app.evaluate(() => globalThis.pitterBrowser.createProfile('Other me').id)
  const move = async (to: string) => {
    await app.evaluate((_e, a) => globalThis.pitterBrowser.switchProfile(a.id, a.to), { id, to })
    await expect.poll(() => page(id), { timeout: 10_000 }).toMatchObject({ loading: false, title: 'jar' })
  }
  await move(other)
  expect(await read()).not.toContain('me')
  await win.locator('[data-active-pane] .browser-chip', { hasText: 'Other me' }).waitFor()
  // Click through to the management dialog and open it.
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

test('imported cookie files are used by pages of the chosen profile', async () => {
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
  // The test window does not look for real browsers and sees only the fake Firefox made here.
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
    { domain: '127.0.0.1', name: 'got', value: 'imported', path: '/', sameSite: 'lax' },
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
  await expect.poll(() => run<string>('import', 'document.cookie')).toContain('from=fox; got=imported')
}, 30_000)

// Keep this last. It passes if the afterAll that quits the app finishes in time.
test('the app quits even while a login is being asked for', async () => {
  await app.evaluate(() => globalThis.pitterBrowser.clearData())
  const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, `${site.url}/secret?quit`)
  await win.locator(`[data-tab="browser-${id}"] [role=tab]`).click()
  await ask().waitFor()
})

test('puts dictated text at the cursor of the focused field, but not in a password field or without focus', async () => {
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
  // With several inner frames, it goes into the focused one.
  await run(
    '받아쓰기',
    `f1.contentDocument.getElementById('t').focus(); f2.contentDocument.getElementById('t').focus(); 0`,
  )
  expect(await say('둘째')).toBe(true)
  expect(await run('받아쓰기', '[f1, f2].map((f) => f.contentDocument.getElementById("t").value).join("/")')).toBe(
    '/둘째',
  )
})
