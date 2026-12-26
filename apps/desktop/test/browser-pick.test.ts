import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { PickedElement } from '@pitter/protocol'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { startSite } from './site.js'

// Picks elements in the built app. The window is hidden and data goes to a temporary folder.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
const AREA = { x: 300, y: 200, width: 700, height: 500 }
declare global {
  var pitterFocused: () => number
}
type Bridge = { pitter: { sessionToken: string } }
let app: ElectronApplication
let win: Page
let userData: string
let site: Awaited<ReturnType<typeof startSite>>
let page: string

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'krill-browser-pick-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

const place = (id: string) =>
  win.evaluate(`window.pitter.browser.place(${JSON.stringify(id)}, ${JSON.stringify(AREA)})`)
/** Works in the webContents of the test page. */
const at = <T>(what: 'js' | 'attached' | 'cdp', code = '', params: object = {}) =>
  app.evaluate(
    async ({ webContents }, a) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
      if (a.what === 'attached') return wc.debugger.isAttached() as T
      if (a.what === 'cdp') return (await wc.debugger.sendCommand(a.code, a.params)) as T
      return (await wc.executeJavaScript(a.code)) as T
    },
    { what, code, params },
  )
/** Starts picking through the route the window uses. */
const pick = (id = page, copy = false) =>
  win.evaluate(
    ({ id, copy }) =>
      fetch(`/api/v1/browser/pages/${id}/pick`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${(window as unknown as Bridge).pitter.sessionToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ copy }),
      }).then((r) => r.json() as Promise<{ element: PickedElement | null }>),
    { id, copy },
  )
const attached = () => expect.poll(() => at<boolean>('attached')).toBe(true)
const click = async (x: number, y: number) => {
  // Give inspect mode time to turn on.
  await new Promise((r) => setTimeout(r, 500))
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await at('cdp', 'Input.dispatchMouseEvent', {
      type,
      x,
      y,
      ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }),
    }).catch((e: Error) => {
      // Picking may end at the press and detach the debugger.
      if (!/not attached|no target|target closed|detached/i.test(e.message)) throw e
    })
}
/** The ratio and center color of the image. */
const look = (image: string) =>
  app.evaluate(({ nativeImage }, b64) => {
    const im = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'))
    const { width, height } = im.getSize()
    const i = (Math.floor(height * 0.2) * width + Math.floor(width / 2)) * 4
    const [b, g, r] = im.toBitmap().subarray(i, i + 3)
    return {
      ratio: Math.round((width / height) * 10) / 10, // With the highlight mixed in, even an off color exceeds 60. Pure colors also differ slightly by display profile.
      color: [r, g, b].map((c) => (c! > 120 ? 'on' : c! < 60 ? 'off' : c!)),
    }
  }, image)

const open = async () => {
  // Open it after all pages of the previous test have closed. A late close could be confused with a new page at the same address.
  await app.evaluate(() => {
    const browser = globalThis.pitterBrowser
    for (const p of browser.snapshot().pages) browser.closePage(p.id)
  })
  await expect
    .poll(() =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().some((w) => w.getURL().endsWith('/pick'))),
    )
    .toBe(false)
  page = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, `${site.url}/pick`)
  await expect
    .poll(() => at<string>('js', 'document.readyState + !!document.getElementById("low")').catch(() => ''))
    .toBe('completetrue')
  await place(page)
}
beforeEach(open)

test('returns the element clicked in my tab, the page gets no click, and the debugger detaches', async () => {
  const got = pick()
  await attached()
  await click(100, 70)
  const { element } = await got
  expect(element).toMatchObject({ url: `${site.url}/pick`, selector: '#buy' })
  expect(element!.html).toContain('>Buy</button>')
  expect(element!.styles['background-color']).toBe('rgb(200, 0, 0)')
  // 216×76 with the margin, and red without the highlight mixed in.
  expect(await look(element!.image!)).toEqual({ ratio: 2.8, color: ['on', 'off', 'off'] })
  expect(await at('attached')).toBe(false)
  expect(await at('js', 'document.title')).toBe('Pick')
})

test('moves from the picked element to sibling, inner and outer elements', async () => {
  const got = pick()
  await attached()
  await click(100, 70)
  const { element } = await got
  const step = (from: string, to: string) =>
    win.evaluate(
      ({ page, from, to }) =>
        fetch(`/api/v1/browser/pages/${page}/pick/step`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${(window as unknown as Bridge).pitter.sessionToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ from, to }),
        }).then((r) => r.json() as Promise<{ element: PickedElement | null }>),
      { page, from, to },
    )
  // There is nothing to pick before the first element.
  expect((await step(element!.ref!, 'previous')).element).toBeNull()
  const form = (await step(element!.ref!, 'next')).element!
  expect(form.selector).toBe('#f')
  expect((await step(form.ref!, 'child')).element!.selector).toBe('#pw')
  expect((await step(form.ref!, 'previous')).element!.selector).toBe('#buy')
  // body cannot be picked.
  expect((await step(form.ref!, 'parent')).element).toBeNull()
})

test('the picking highlight does not stay in the image even when picking repeatedly', async () => {
  for (let i = 0; i < 8; i++) {
    const got = pick()
    await attached()
    await click(100, 70)
    expect((await look((await got).element!.image!)).color).toEqual(['on', 'off', 'off'])
  }
}, 20_000)

test('does not send an old image when the screen without the highlight is not painted in time', async () => {
  // The answer that the screen was repainted never comes.
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
    wc.executeJavaScriptInIsolatedWorld = () => new Promise(() => {})
  })
  const got = pick()
  await attached()
  await click(100, 70)
  const { element } = await got
  expect(element).toMatchObject({ selector: '#buy', noImage: 'failed' })
  expect(element!.image).toBeUndefined()
}, 20_000)

test('captures the right place on a scrolled page too', async () => {
  await at('js', 'scrollTo(0, 1900)')
  const got = pick()
  await attached()
  await click(100, 130)
  const { element } = await got
  expect(element!.selector).toBe('#low')
  expect(await look(element!.image!)).toEqual({ ratio: 2.8, color: ['off', 'off', 'on'] })
})

test('picks inside a cross-origin iframe too', async () => {
  const got = pick()
  await attached()
  await click(100, 280)
  const { element } = await got
  expect(element).toMatchObject({ url: `${site.url}/pick`, selector: '#in' })
  expect(element!.frame).toMatch(/\/pick-inner$/)
  expect(await look(element!.image!)).toEqual({ ratio: 2.4, color: ['off', 'on', 'off'] })
})

test('gives neither value nor image when a password is shown as text', async () => {
  const got = pick()
  await attached()
  await click(320, 190)
  const { element } = await got
  expect(element!.selector).toBe('#f')
  expect(element!.noImage).toBe('secret')
  expect(element!.image).toBeUndefined()
  expect(JSON.stringify(element)).not.toContain('hunter2')
})

test('recognizes a password field even when only its name or label says so', async () => {
  for (const [y, id, value] of [
    [90, '#f2', 'hunter3'],
    [190, '#f3', 'hunter4'],
  ] as const) {
    const got = pick()
    await attached()
    await click(590, y)
    const { element } = await got
    expect(element).toMatchObject({ selector: id, noImage: 'secret' })
    expect(JSON.stringify(element)).not.toContain(value)
  }
  // Ordinary fields are sent as is.
  const got = pick()
  await attached()
  await click(590, 290)
  const { element } = await got
  expect(element!.selector).toBe('#f4')
  expect(element!.html).toContain('krill')
  expect(element!.image).toBeTruthy()
})

test('the Pitter window takes the input when the page receiving it is detached', async () => {
  // A hidden window has no focus, so assume the page has it and check whether the window is focused.
  const moved = (focused: boolean) =>
    app.evaluate(
      ({ webContents }, a) => {
        const all = webContents.getAllWebContents()
        const inner = all.find((w) => w.getURL().endsWith('/pick'))!
        const outer = all.find((w) => w.getURL().startsWith(a.url))!
        let n = 0
        inner.isFocused = () => a.focused
        outer.focus = () => void n++
        globalThis.pitterFocused = () => n
      },
      { focused, url: new URL(win.url()).origin },
    )
  const drop = async () => {
    await win.evaluate(`window.pitter.browser.place(${JSON.stringify(page)}, null)`)
    await new Promise((r) => setTimeout(r, 200))
    return app.evaluate(() => globalThis.pitterFocused())
  }
  await moved(false)
  expect(await drop()).toBe(0)
  await place(page)
  await moved(true)
  expect(await drop()).toBe(1)
})

/** Records mouse events the page received while picking. */
const listen = () =>
  at(
    'js',
    "if (!window.got) for (const t of ['mousedown', 'mouseup', 'click', 'contextmenu']) addEventListener(t, () => got.push(t), true); window.got = []",
  )
/** Presses without moving. macOS sometimes sends no movement to a page that was detached and placed again. */
const press = async (x: number, y: number, button = 'left') => {
  await new Promise((r) => setTimeout(r, 500))
  for (const type of ['mousePressed', 'mouseReleased'])
    await at('cdp', 'Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 }).catch((e: Error) => {
      if (!/not attached|no target|target closed|detached/i.test(e.message)) throw e
    })
}

test('picks even if the mouse never moved, and the press does not reach the page', async () => {
  for (const [zoom, y, selector] of [
    [1, 70, '#buy'],
    [1, 280, '#in'],
    [1.5, 70, '#buy'],
  ] as const) {
    await app.evaluate(({ webContents }, z) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().endsWith('/pick'))!
        .setZoomFactor(z)
    }, zoom)
    await listen()
    const got = pick()
    await attached()
    await press(100, y)
    expect((await got).element?.selector).toBe(selector)
    await new Promise((r) => setTimeout(r, 100))
    expect(await at('js', 'got')).toEqual([])
  }
  // A press after picking reaches the page from the start.
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
    for (const type of ['mouseDown', 'mouseUp'] as const)
      wc.sendInputEvent({ type, x: 100, y: 70, button: 'left', clickCount: 1 })
  })
  await expect.poll(() => at('js', 'got')).toEqual(['mousedown', 'mouseup', 'click'])
}, 20_000)

test('a right click while picking neither reaches the page nor picks', async () => {
  await listen()
  const got = pick()
  await attached()
  await press(100, 70, 'right')
  await new Promise((r) => setTimeout(r, 200))
  expect(await at('js', 'got')).toEqual([])
  expect(await at('attached')).toBe(true)
  await press(100, 70)
  expect((await got).element?.selector).toBe('#buy')
})

test('a fast double click while picking does not reach the page', async () => {
  await listen()
  const got = pick()
  await attached()
  await new Promise((r) => setTimeout(r, 500))
  const held = await app.evaluate(({ BrowserWindow, webContents }, area) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
    const from = BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().startsWith('http://127.0.0.1:') && w.contentView.children.length > 0)!
      .getContentBounds()
    // Give screen coordinates too, like real mouse events.
    const on = { x: 100, y: 70, globalX: from.x + area.x + 100, globalY: from.y + area.y + 70 }
    // Check that the app blocked it before it reached the page. If the inspector swallows a press that got through, the page alone does not show it.
    const held: boolean[] = []
    const watch = (e: Electron.Event) => void held.push(e.defaultPrevented)
    wc.on('before-mouse-event', watch)
    for (const clickCount of [1, 2])
      for (const type of ['mouseDown', 'mouseUp'] as const)
        wc.sendInputEvent({ type, ...on, button: 'left', clickCount })
    wc.off('before-mouse-event', watch)
    return held
  }, AREA)
  expect(held).toEqual([true, true, true, true])
  expect((await got).element?.selector).toBe('#buy')
  await new Promise((r) => setTimeout(r, 200))
  expect(await at('js', 'got')).toEqual([])
})

test('picking ends when the screen drops the request or the tab closes', async () => {
  const cut = win.evaluate((i) => {
    const c = new AbortController()
    Object.assign(globalThis, { cut: () => c.abort() })
    return fetch(`/api/v1/browser/pages/${i}/pick`, {
      method: 'POST',
      signal: c.signal,
      headers: { authorization: `Bearer ${(window as unknown as Bridge).pitter.sessionToken}` },
    }).then(
      () => 'done',
      () => 'cut',
    )
  }, page)
  await attached()
  await win.evaluate('cut()')
  expect(await cut).toBe('cut')
  await expect.poll(() => at('attached')).toBe(false)
  const got = pick()
  await attached()
  await app.evaluate((_e, p) => globalThis.pitterBrowser.closePage(p), page)
  expect(await got).toEqual({ element: null })
})

test('closing the tab repeatedly while picking does not crash the app', async () => {
  for (let i = 0; i < 25; i++) {
    const got = pick()
    await attached()
    // Make cleanup commands and closing overlap in different ways.
    await new Promise((r) => setTimeout(r, (i * 7) % 60))
    await app.evaluate((_e, p) => globalThis.pitterBrowser.closePage(p), page)
    expect(await got).toEqual({ element: null })
    await open()
  }
}, 60_000)

test('cancelling on a frozen page still detaches the debugger', async () => {
  const cut = win.evaluate((i) => {
    const c = new AbortController()
    Object.assign(globalThis, { cut: () => c.abort() })
    return fetch(`/api/v1/browser/pages/${i}/pick`, {
      method: 'POST',
      signal: c.signal,
      headers: { authorization: `Bearer ${(window as unknown as Bridge).pitter.sessionToken}` },
    }).catch(() => 'cut')
  }, page)
  await attached()
  await new Promise((r) => setTimeout(r, 300))
  // Answers no command for 6 seconds.
  const frozen = at('js', 'const t = Date.now(); while (Date.now() - t < 6000); "thawed"')
  await new Promise((r) => setTimeout(r, 200))
  await win.evaluate('cut()')
  expect(await cut).toBe('cut')
  await expect.poll(() => at('attached'), { timeout: 3000 }).toBe(false)
  expect(await Promise.race([frozen, Promise.resolve('frozen')])).toBe('frozen')
  expect(await frozen).toBe('thawed')
  // It can be picked again after it thaws.
  const got = pick()
  await attached()
  await click(100, 70)
  expect((await got).element!.selector).toBe('#buy')
}, 20_000)

test('picks in a taken-over space and refuses in a space an agent controls', async () => {
  const id = await app.evaluate(async (_e, url) => {
    const { pitterAgents: agents, pitterBrowser: browser } = globalThis
    for (const p of browser.snapshot().pages) browser.closePage(p.id)
    const { id } = agents.create({ name: 'Test' })
    await agents.act(agents.start(id).id, { open: url })
    return id
  }, `${site.url}/pick`)
  const shared = `${id}-p1`
  expect(await pick(shared)).toMatchObject({ code: 'page_closed' })
  await app.evaluate((_e, i) => globalThis.pitterAgents.take(i), id)
  await place(shared)
  const got = pick(shared)
  await click(100, 70)
  const { element } = await got
  expect(element).toMatchObject({ selector: '#buy' })
  expect(element!.image).toBeTruthy()
  expect(await at('js', 'document.title')).toBe('Pick')
  // After picking, presses reach the page again.
  await click(100, 70)
  await expect.poll(() => at('js', 'document.title')).toBe('Pressed')
  await app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)
})

test('while inspection is getting ready, only the first pressed position is passed on once it is ready', async () => {
  await listen()
  const points = await app.evaluate(
    ({ BrowserWindow, webContents }, { id, area }) => {
      const mouse = globalThis.pitterBrowser.holdMouse(id)
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
      wc.setZoomFactor(1)
      const from = BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().startsWith('http://127.0.0.1:') && w.contentView.children.length > 0)!
        .getContentBounds()
      const seen: { x: number; y: number }[] = []
      try {
        for (const x of [100, 160]) {
          for (const type of ['mouseDown', 'mouseUp'] as const) {
            wc.sendInputEvent({
              type,
              x,
              y: 70,
              globalX: from.x + area.x + x,
              globalY: from.y + area.y + 70,
              button: 'left',
              clickCount: 1,
            })
          }
        }
        mouse.onPress((p) => seen.push(p))
        return seen
      } finally {
        mouse.done()
      }
    },
    { id: page, area: AREA },
  )
  expect(points).toEqual([{ x: 100, y: 70 }])
  expect(await at('js', 'got')).toEqual([])
})

/** Presses a key while pointing at one place on the page. */
const pointAndPress = (x: number, y: number, key: string) =>
  app.evaluate(
    ({ BrowserWindow, webContents }, { x, y, key, area }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
      const from = BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().startsWith('http://127.0.0.1:') && w.contentView.children.length > 0)!
        .getContentBounds()
      wc.sendInputEvent({ type: 'mouseMove', x, y, globalX: from.x + area.x + x, globalY: from.y + area.y + y })
      for (const type of ['keyDown', 'char', 'keyUp'] as const) wc.sendInputEvent({ type, keyCode: key })
    },
    { x, y, key, area: AREA },
  )
const settle = () => new Promise((r) => setTimeout(r, 500))

test('when picking to copy, C or S picks what is pointed at and the page gets no keys or presses', async () => {
  await at('js', "window.keys = []; addEventListener('keydown', (e) => keys.push(e.code)); undefined")
  for (const key of ['c', 's']) {
    const got = pick(page, true)
    await attached()
    await settle()
    await pointAndPress(100, 70, key)
    const { element } = await got
    expect(element).toMatchObject({ selector: '#buy', key })
    expect((await look(element!.image!)).color).toEqual(['on', 'off', 'off'])
  }
  expect(await at('js', 'keys')).toEqual([])
  expect(await at('js', 'document.title')).toBe('Pick')
  // When picking to add a note, keys are not blocked and do not pick.
  const got = pick()
  await attached()
  await settle()
  await pointAndPress(100, 70, 'c')
  await expect.poll(() => at('js', 'keys')).toEqual(['KeyC'])
  await click(100, 70)
  expect((await got).element).not.toHaveProperty('key')
}, 20_000)

test('puts picked text and images on the clipboard of the app, and refuses what is not an image', async () => {
  // Leave the user's clipboard alone.
  await app.evaluate(({ clipboard }) => {
    const wrote: unknown[] = ((globalThis as unknown as { wrote: unknown[] }).wrote = [])
    clipboard.writeText = async (t) => void wrote.push(t)
    clipboard.write = async ([item]) => {
      const image = Buffer.from(await (await item!.getType('image/png')).arrayBuffer())
      wrote.push([item!.types, image.toString('base64')])
    }
  })
  const copy = (what: object) => win.evaluate(`window.pitter.browser.copy(${JSON.stringify(what)})`)
  const png = await app.evaluate(({ nativeImage }) =>
    nativeImage.createFromBitmap(Buffer.alloc(16, 255), { width: 2, height: 2 }).toPNG().toString('base64'),
  )
  expect(await copy({ text: 'text' })).toBe(true)
  expect(await copy({ png })).toBe(true)
  expect(await copy({ png: 'AAAA' })).toBe(false)
  expect(await copy({})).toBe(false)
  expect(await app.evaluate(() => (globalThis as unknown as { wrote: unknown[] }).wrote)).toEqual([
    'text',
    [['image/png'], png],
  ])
})
