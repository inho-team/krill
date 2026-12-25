import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { PickedElement } from '@pitter/protocol'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { startSite } from './site.js'

// 빌드한 앱에서 요소를 고른다. 창은 숨기고 데이터는 임시 폴더에 둔다.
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
/** 시험 페이지의 webContents에서 일한다. */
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
/** 창이 쓰는 경로로 고르기를 시작한다. */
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
  // 검사 모드가 켜질 시간을 준다.
  await new Promise((r) => setTimeout(r, 500))
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await at('cdp', 'Input.dispatchMouseEvent', {
      type,
      x,
      y,
      ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }),
    }).catch((e: Error) => {
      // 누르는 순간 고르기가 끝나 디버거가 떨어질 수 있다.
      if (!/not attached|no target|target closed|detached/i.test(e.message)) throw e
    })
}
/** 그림의 비율과 가운데 색. */
const look = (image: string) =>
  app.evaluate(({ nativeImage }, b64) => {
    const im = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'))
    const { width, height } = im.getSize()
    const i = (Math.floor(height * 0.2) * width + Math.floor(width / 2)) * 4
    const [b, g, r] = im.toBitmap().subarray(i, i + 3)
    return {
      ratio: Math.round((width / height) * 10) / 10, // 강조 색이 섞이면 꺼진 색도 60을 넘는다. 화면 색 프로필에 따라 순색도 조금 다르다.
      color: [r, g, b].map((c) => (c! > 120 ? 'on' : c! < 60 ? 'off' : c!)),
    }
  }, image)

const open = async () => {
  // 앞 시험의 페이지가 다 닫힌 다음에 연다. 늦게 닫히면 주소가 같은 새 페이지와 헷갈린다.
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

test('내 탭에서 누른 요소를 받고, 페이지는 눌리지 않고, 디버거는 떨어진다', async () => {
  const got = pick()
  await attached()
  await click(100, 70)
  const { element } = await got
  expect(element).toMatchObject({ url: `${site.url}/pick`, selector: '#buy' })
  expect(element!.html).toContain('>사기</button>')
  expect(element!.styles['background-color']).toBe('rgb(200, 0, 0)')
  // 둘레를 더한 216×76에, 강조 색이 섞이지 않은 빨강.
  expect(await look(element!.image!)).toEqual({ ratio: 2.8, color: ['on', 'off', 'off'] })
  expect(await at('attached')).toBe(false)
  expect(await at('js', 'document.title')).toBe('고르기')
})

test('고른 요소에서 옆, 안쪽, 바깥 요소로 옮긴다', async () => {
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
  // 첫 요소의 앞에는 고를 것이 없다.
  expect((await step(element!.ref!, 'previous')).element).toBeNull()
  const form = (await step(element!.ref!, 'next')).element!
  expect(form.selector).toBe('#f')
  expect((await step(form.ref!, 'child')).element!.selector).toBe('#pw')
  expect((await step(form.ref!, 'previous')).element!.selector).toBe('#buy')
  // body는 고르지 않는다.
  expect((await step(form.ref!, 'parent')).element).toBeNull()
})

test('거듭 골라도 고르는 동안의 강조 색이 그림에 남지 않는다', async () => {
  for (let i = 0; i < 8; i++) {
    const got = pick()
    await attached()
    await click(100, 70)
    expect((await look((await got).element!.image!)).color).toEqual(['on', 'off', 'off'])
  }
}, 20_000)

test('강조를 끈 화면이 제때 그려지지 않으면 옛 그림을 보내지 않는다', async () => {
  // 화면이 새로 그려졌다는 답이 오지 않는다.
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

test('스크롤한 페이지에서도 그 자리를 찍는다', async () => {
  await at('js', 'scrollTo(0, 1900)')
  const got = pick()
  await attached()
  await click(100, 130)
  const { element } = await got
  expect(element!.selector).toBe('#low')
  expect(await look(element!.image!)).toEqual({ ratio: 2.8, color: ['off', 'off', 'on'] })
})

test('다른 출처의 iframe 안도 고른다', async () => {
  const got = pick()
  await attached()
  await click(100, 280)
  const { element } = await got
  expect(element).toMatchObject({ url: `${site.url}/pick`, selector: '#in' })
  expect(element!.frame).toMatch(/\/pick-inner$/)
  expect(await look(element!.image!)).toEqual({ ratio: 2.4, color: ['off', 'on', 'off'] })
})

test('글자로 보이는 비밀번호가 있으면 값도 그림도 주지 않는다', async () => {
  const got = pick()
  await attached()
  await click(320, 190)
  const { element } = await got
  expect(element!.selector).toBe('#f')
  expect(element!.noImage).toBe('secret')
  expect(element!.image).toBeUndefined()
  expect(JSON.stringify(element)).not.toContain('hunter2')
})

test('비밀번호 칸이라는 표시가 이름이나 라벨뿐이어도 알아본다', async () => {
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
  // 보통 칸은 그대로 보낸다.
  const got = pick()
  await attached()
  await click(590, 290)
  const { element } = await got
  expect(element!.selector).toBe('#f4')
  expect(element!.html).toContain('krill')
  expect(element!.image).toBeTruthy()
})

test('입력을 받던 페이지를 떼면 Pitter 창이 입력을 받는다', async () => {
  // 숨긴 창에는 초점이 없으므로, 페이지가 초점을 가진 것으로 치고 창에 초점을 주는지 본다.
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

/** 고르는 동안 페이지가 받은 마우스 신호를 적는다. */
const listen = () =>
  at(
    'js',
    "if (!window.got) for (const t of ['mousedown', 'mouseup', 'click', 'contextmenu']) addEventListener(t, () => got.push(t), true); window.got = []",
  )
/** 움직임 없이 누른다. 떼었다 놓은 페이지에는 macOS가 움직임을 보내지 않는 때가 있다. */
const press = async (x: number, y: number, button = 'left') => {
  await new Promise((r) => setTimeout(r, 500))
  for (const type of ['mousePressed', 'mouseReleased'])
    await at('cdp', 'Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 }).catch((e: Error) => {
      if (!/not attached|no target|target closed|detached/i.test(e.message)) throw e
    })
}

test('마우스가 움직인 적이 없어도 고르고, 누름은 페이지에 가지 않는다', async () => {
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
  // 고른 뒤의 누름은 처음부터 페이지에 간다.
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
    for (const type of ['mouseDown', 'mouseUp'] as const)
      wc.sendInputEvent({ type, x: 100, y: 70, button: 'left', clickCount: 1 })
  })
  await expect.poll(() => at('js', 'got')).toEqual(['mousedown', 'mouseup', 'click'])
}, 20_000)

test('고르는 동안 오른쪽 누름은 페이지에 가지도, 고르지도 않는다', async () => {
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

test('고르는 동안 빠르게 두 번 눌러도 페이지에 가지 않는다', async () => {
  await listen()
  const got = pick()
  await attached()
  await new Promise((r) => setTimeout(r, 500))
  const held = await app.evaluate(({ BrowserWindow, webContents }, area) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/pick'))!
    const from = BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().startsWith('http://127.0.0.1:') && w.contentView.children.length > 0)!
      .getContentBounds()
    // 실제 마우스의 신호처럼 화면 좌표도 준다.
    const on = { x: 100, y: 70, globalX: from.x + area.x + 100, globalY: from.y + area.y + 70 }
    // 페이지에 닿기 전에 앱이 막았는지 본다. 통과한 누름을 검사 도구가 삼키면 페이지만 봐서는 모른다.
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

test('화면이 요청을 끊거나 탭을 닫으면 고르기가 끝난다', async () => {
  const cut = win.evaluate((i) => {
    const c = new AbortController()
    Object.assign(globalThis, { cut: () => c.abort() })
    return fetch(`/api/v1/browser/pages/${i}/pick`, {
      method: 'POST',
      signal: c.signal,
      headers: { authorization: `Bearer ${(window as unknown as Bridge).pitter.sessionToken}` },
    }).then(
      () => '끝',
      () => '끊음',
    )
  }, page)
  await attached()
  await win.evaluate('cut()')
  expect(await cut).toBe('끊음')
  await expect.poll(() => at('attached')).toBe(false)
  const got = pick()
  await attached()
  await app.evaluate((_e, p) => globalThis.pitterBrowser.closePage(p), page)
  expect(await got).toEqual({ element: null })
})

test('고르는 중에 탭을 거듭 닫아도 앱이 죽지 않는다', async () => {
  for (let i = 0; i < 25; i++) {
    const got = pick()
    await attached()
    // 정리하는 명령과 닫히는 때가 여러 모양으로 겹치게 한다.
    await new Promise((r) => setTimeout(r, (i * 7) % 60))
    await app.evaluate((_e, p) => globalThis.pitterBrowser.closePage(p), page)
    expect(await got).toEqual({ element: null })
    await open()
  }
}, 60_000)

test('멈춘 페이지에서 취소해도 디버거가 떨어진다', async () => {
  const cut = win.evaluate((i) => {
    const c = new AbortController()
    Object.assign(globalThis, { cut: () => c.abort() })
    return fetch(`/api/v1/browser/pages/${i}/pick`, {
      method: 'POST',
      signal: c.signal,
      headers: { authorization: `Bearer ${(window as unknown as Bridge).pitter.sessionToken}` },
    }).catch(() => '끊음')
  }, page)
  await attached()
  await new Promise((r) => setTimeout(r, 300))
  // 6초 동안 아무 명령에도 답하지 않는다.
  const frozen = at('js', 'const t = Date.now(); while (Date.now() - t < 6000); "풀림"')
  await new Promise((r) => setTimeout(r, 200))
  await win.evaluate('cut()')
  expect(await cut).toBe('끊음')
  await expect.poll(() => at('attached'), { timeout: 3000 }).toBe(false)
  expect(await Promise.race([frozen, Promise.resolve('멈춤')])).toBe('멈춤')
  expect(await frozen).toBe('풀림')
  // 풀린 뒤에는 다시 고를 수 있다.
  const got = pick()
  await attached()
  await click(100, 70)
  expect((await got).element!.selector).toBe('#buy')
}, 20_000)

test('가져온 공간에서는 고르고, 에이전트가 조작하는 공간에서는 거절한다', async () => {
  const id = await app.evaluate(async (_e, url) => {
    const { pitterAgents: agents, pitterBrowser: browser } = globalThis
    for (const p of browser.snapshot().pages) browser.closePage(p.id)
    const { id } = agents.create({ name: '시험' })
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
  expect(await at('js', 'document.title')).toBe('고르기')
  // 고른 뒤에는 누름이 다시 페이지에 간다.
  await click(100, 70)
  await expect.poll(() => at('js', 'document.title')).toBe('눌림')
  await app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)
})

test('검사 준비 중 누른 첫 위치만 준비가 끝난 뒤 전달한다', async () => {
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

/** 페이지의 한 곳을 가리킨 채 키를 누른다. */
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

test('복사하려고 고를 때는 가리킨 채 C나 S를 눌러 고르고, 페이지는 키와 누름을 받지 않는다', async () => {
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
  expect(await at('js', 'document.title')).toBe('고르기')
  // 메모하려고 고를 때는 키를 막지 않고, 키로 고르지도 않는다.
  const got = pick()
  await attached()
  await settle()
  await pointAndPress(100, 70, 'c')
  await expect.poll(() => at('js', 'keys')).toEqual(['KeyC'])
  await click(100, 70)
  expect((await got).element).not.toHaveProperty('key')
}, 20_000)

test('고른 글과 그림을 앱의 클립보드에 넣고, 그림이 아니면 넣지 않는다', async () => {
  // 쓰는 사람의 클립보드는 건드리지 않는다.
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
  expect(await copy({ text: '글' })).toBe(true)
  expect(await copy({ png })).toBe(true)
  expect(await copy({ png: 'AAAA' })).toBe(false)
  expect(await copy({})).toBe(false)
  expect(await app.evaluate(() => (globalThis as unknown as { wrote: unknown[] }).wrote)).toEqual([
    '글',
    [['image/png'], png],
  ])
})
