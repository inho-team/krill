import { _electron as electron, chromium, type ElectronApplication, type Page } from '@playwright/test'
import { decodeDeviceFrame, type BrowserScreenInput, type BrowserScreenMessage } from '@pitter/protocol'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// 빌드한 앱의 외부 포트에 등록한 폰으로 붙어, 공간을 이어받아 조작하고 돌려준다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let userData: string
let site: Awaited<ReturnType<typeof startSite>>
let ext: string
let cookie: string
const open: WebSocket[] = []

const local = async <T>(method: string, path: string, body?: unknown) =>
  (await win.evaluate(
    async (a) => {
      const { sessionToken } = (window as unknown as { pitter: { sessionToken: string } }).pitter
      const r = await fetch(a.path, {
        method: a.method,
        headers: { authorization: `Bearer ${sessionToken}`, 'content-type': 'application/json' },
        ...(a.body === undefined ? {} : { body: JSON.stringify(a.body) }),
      })
      return (await r.json()) as unknown
    },
    { method, path, body },
  )) as T
const phone = (method: string, path: string, body?: unknown) =>
  fetch(`${ext}${path}`, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'krill-phone-test-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  // 듣는 쪽이 없으면 Playwright가 경고 창을 먼저 닫는다.
  app.context().on('dialog', () => {})
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  const { port } = await local<{ port: number }>('PATCH', '/api/v1/remote', { enabled: true })
  ext = `http://127.0.0.1:${port}`
  const { code } = await local<{ code: string }>('POST', '/api/v1/remote/code')
  const paired = await phone('POST', '/api/v1/pair', { code, name: '시험 폰' })
  cookie = paired.headers.get('set-cookie')!.split(';')[0]!
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)
afterEach(async () => {
  for (const ws of open.splice(0)) ws.close()
  await app.evaluate(async () => {
    for (const s of globalThis.pitterBrowser.snapshot().spaces) await globalThis.pitterAgents.finish(s.id)
  })
})

async function handoff(path: string) {
  const id = await app.evaluate(async (_e, url) => {
    const { pitterAgents: agents } = globalThis
    const { id } = agents.create({ name: '시험' })
    const run = agents.start(id)
    await agents.act(run.id, { open: url })
    agents.handoff(id, '로그인해 주세요')
    run.end()
    return id
  }, `${site.url}${path}`)
  return { id, page: `${id}-p1` }
}
/** 폰의 화면 하나. */
async function watch(page: string) {
  const ws = new WebSocket(`${ext.replace('http', 'ws')}/api/v1/browser-ws?page=${encodeURIComponent(page)}&cursor=1`, {
    headers: { cookie },
  } as unknown as string[])
  open.push(ws)
  ws.binaryType = 'arraybuffer'
  const s = {
    frames: 0,
    size: [0, 0],
    prompt: null as Extract<BrowserScreenMessage, { type: 'prompt' }>['prompt'],
    notice: '',
  }
  ws.onmessage = ({ data }) => {
    if (typeof data === 'string') {
      const m = JSON.parse(data) as BrowserScreenMessage
      if (m.type === 'prompt') s.prompt = m.prompt
      else if (m.type === 'notice') s.notice = m.code
      // 보는 화면이 답하지 않으면 에이전트가 커서를 기다린다.
      else ws.send(JSON.stringify({ type: 'arrived', n: m.n } satisfies BrowserScreenInput))
      return
    }
    s.frames++
    s.size = jpegSize(decodeDeviceFrame(data as ArrayBuffer).data)
  }
  await new Promise((r) => (ws.onopen = r))
  const send = (m: BrowserScreenInput) => ws.send(JSON.stringify(m))
  const width = 390
  const height = 900
  return Object.assign(s, {
    send,
    tap: (x: number, y: number) => {
      for (const phase of ['begin', 'end'] as const) send({ type: 'touch', phase, x: x / width, y: y / height })
    },
    fit: () => send({ type: 'size', width, height }),
    /** 물음을 기다려 답한다. */
    reply: async (kind: string, value: boolean | string | number[]) => {
      await expect.poll(() => s.prompt?.kind).toBe(kind)
      const asked = s.prompt!
      send({ type: 'answer', id: asked.id, value })
      await expect.poll(() => s.prompt?.id).not.toBe(asked.id)
      return asked
    },
  })
}
/** JPEG 머리에서 가로와 세로를 읽는다. */
function jpegSize(b: Uint8Array): number[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let i = 2; i < b.length; i += 2 + v.getUint16(i + 2))
    if (b[i + 1]! >= 0xc0 && b[i + 1]! <= 0xc2) return [v.getUint16(i + 7), v.getUint16(i + 5)]
  return [0, 0]
}
const inPage = <T>(url: string, code: string) =>
  app.evaluate(
    async ({ webContents }, a) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes(a.url))!
      return (await wc.executeJavaScript(a.code)) as T
    },
    { url, code },
  )

test('폰에서 로그인을 마치고 돌려주면 에이전트가 로그인한 채 이어 간다', async () => {
  const { id, page } = await handoff('/signin')
  const waiting = app.evaluate(
    (_e, i) => globalThis.pitterAgents.wait(i, 50_000, new AbortController().signal).then((r) => r.answer?.kind),
    id,
  )
  waiting.catch(() => {})
  const s = await watch(page)
  await expect.poll(() => s.size[0]).toBeGreaterThan(s.size[1]!)
  s.fit()
  expect((await phone('POST', `/api/v1/browser/spaces/${id}/take`)).status).toBe(200)
  await expect.poll(() => inPage('/signin', '[innerWidth, innerHeight]')).toEqual([390, 900])
  // 그림도 폰의 비율로 온다.
  await expect.poll(() => Math.abs(s.size[0]! / s.size[1]! - 390 / 900)).toBeLessThan(0.01)

  const focus = () => inPage('/signin', 'document.activeElement.id')
  s.tap(100, 40)
  await expect.poll(focus).toBe('user')
  s.send({ type: 'text', text: '서하' })
  s.tap(100, 100)
  await expect.poll(focus).toBe('pw')
  s.send({ type: 'text', text: 'secret!' })
  s.tap(100, 160)
  expect(await s.reply('select', [1])).toMatchObject({
    options: [{ label: '서울', selected: true }, { label: '부산' }, { label: '제주', disabled: true }],
  })
  s.tap(100, 220)
  expect(await s.reply('input', '2001-02-03')).toMatchObject({ input: 'date', value: '' })
  expect(await inPage('/signin', '[user.value, pw.value, area.value, day.value]')).toEqual([
    '서하',
    'secret!',
    '부산',
    '2001-02-03',
  ])
  expect(await inPage('/signin', 'changed')).toMatch(/area.*day/)
  s.tap(100, 340)
  expect(await s.reply('dialog', true)).toMatchObject({ dialog: 'confirm', message: '로그인할까요?' })
  await expect.poll(() => inPage('/login', 'document.title')).toBe('login')

  expect((await phone('POST', `/api/v1/browser/spaces/${id}/return`, {})).status).toBe(200)
  expect(await waiting).toBe('handoff')
  const title = await app.evaluate(
    async (_e, a) => {
      const run = globalThis.pitterAgents.start(a.id)
      await globalThis.pitterAgents.act(run.id, { page: 'p1', action: { do: 'goto', url: a.url } })
      const r = await globalThis.pitterAgents.act(run.id, {
        page: 'p1',
        action: { do: 'evaluate', code: 'document.title + innerWidth' },
      })
      return String(r.receipt.value)
    },
    { id, url: `${site.url}/me` },
  )
  expect(title).toContain(encodeURIComponent('서하'))
  expect(title).toMatch(/1280$/)
}, 60_000)

test('다른 출처의 목록, 팝업, 끌어 내리기도 폰에서 된다', async () => {
  const { id, page } = await handoff('/signin')
  const s = await watch(page)
  s.fit()
  await phone('POST', `/api/v1/browser/spaces/${id}/take`)
  await expect.poll(() => inPage('/signin', 'innerWidth')).toBe(390)
  await inPage('/signin', "addEventListener('message', (e) => (window.got = e.data)); 0")
  await expect.poll(() => s.size[0]! > 0 && s.size[0]! < s.size[1]!).toBe(true)
  s.tap(100, 280)
  await s.reply('select', [1])
  await expect.poll(() => inPage('/signin', 'window.got')).toBe('나')
  s.tap(100, 400)
  await expect
    .poll(() => app.evaluate((_e, i) => globalThis.pitterBrowser.pagesOf(i).map((p) => p.title), id))
    .toEqual(['로그인', 'popup'])
  const p2 = await watch(`${id}-p2`)
  await expect.poll(() => p2.frames).toBeGreaterThan(0)
  s.tap(100, 460)
  await expect.poll(() => s.notice).toBe('file')
  s.send({ type: 'touch', phase: 'begin', x: 0.9, y: 0.8 })
  for (let y = 0.78; y > 0.2; y -= 0.04) s.send({ type: 'touch', phase: 'move', x: 0.9, y })
  s.send({ type: 'touch', phase: 'end', x: 0.9, y: 0.2 })
  await expect.poll(() => inPage('/signin', 'scrollY')).toBeGreaterThan(200)
}, 40_000)

test('맥에는 창이 뜨지 않고 소리와 클립보드도 그대로다', async () => {
  const { id, page } = await handoff('/signin')
  const s = await watch(page)
  s.fit()
  await phone('POST', `/api/v1/browser/spaces/${id}/take`)
  const state = () =>
    app.evaluate(({ BrowserWindow, webContents }) => ({
      windows: BrowserWindow.getAllWindows().length,
      stage: BrowserWindow.getAllWindows()
        .find((w) => w.getTitle() === 'Pitter browser')!
        .getOpacity(),
      muted: webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('/signin'))!
        .isAudioMuted(),
    }))
  expect(await state()).toEqual({ windows: 2, stage: 0, muted: true })
  expect(
    await inPage('/signin', "navigator.permissions.query({ name: 'clipboard-write' }).then((r) => r.state)"),
  ).not.toBe('granted')
  // 맥에서 가져가면 폰의 입력이 더 들어가지 않는다.
  await local('POST', `/api/v1/browser/spaces/${id}/take`, {})
  await expect.poll(() => s.frames).toBeGreaterThan(0)
  s.tap(100, 40)
  s.send({ type: 'text', text: '늦은 글' })
  await new Promise((r) => setTimeout(r, 300))
  expect(await inPage('/signin', 'user.value')).toBe('')
})

test('폰 화면만으로 부탁받은 로그인을 마치고 돌려주고, 기기를 해제하면 끊긴다', async () => {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      locale: 'ko-KR',
    })
    const [name, value] = [cookie.slice(0, cookie.indexOf('=')), cookie.slice(cookie.indexOf('=') + 1)]
    await context.addCookies([{ name, value, url: ext }])
    const p = await context.newPage()
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(ext)
    await p.getByRole('button', { name: '스페이스' }).waitFor()
    const { id } = await handoff('/signin')
    const waiting = app.evaluate(
      (_e, i) => globalThis.pitterAgents.wait(i, 50_000, new AbortController().signal).then((r) => r.answer?.kind),
      id,
    )
    waiting.catch(() => {})
    // 알림에서 연 것처럼 들어간다.
    await p.goto(`${ext}/?space=${id}`)
    await p.getByText('로그인해 주세요').waitFor()
    await shot(p, '1-ask')
    await p.getByRole('button', { name: '이어받기' }).tap()
    await p.getByText('내가 조작 중').waitFor()
    const screen = p.getByRole('img', { name: '로그인' })
    const size = async () => await inPage<number[]>('/signin', '[innerWidth, innerHeight]')
    /** 페이지가 폰에 보이는 칸과 같은 크기가 되고 그 그림이 온다. 자판을 여닫은 직후에는 셋이 어긋난다. */
    const settled = () =>
      expect
        .poll(async () => {
          const [box, [w, h]] = [await screen.boundingBox(), await size()]
          const cell = await screen.evaluate((c) => {
            const r = c.parentElement!.parentElement!.getBoundingClientRect()
            return [r.width, r.height]
          })
          const near = (a: number, b: number) => Math.abs(a - b) <= 1
          return !!box && near(box.width, w!) && near(box.height, h!) && near(cell[0]!, w!) && near(cell[1]!, h!)
        })
        .toBe(true)
    const tap = async (x: number, y: number) => {
      await settled()
      const box = (await screen.boundingBox())!
      await p.touchscreen.tap(box.x + x, box.y + y)
    }
    const focus = () => inPage('/signin', 'document.activeElement.id')
    await shot(p, '2-mine')
    await tap(100, 40)
    await expect.poll(focus).toBe('user')
    await p.getByRole('button', { name: '자판' }).tap()
    await p.keyboard.insertText('서하')
    await expect.poll(() => inPage('/signin', 'user.value')).toBe('서하')
    await tap(100, 100)
    await expect.poll(focus).toBe('pw')
    // 다른 칸을 눌러도 자판은 그대로 열려 있다.
    await p.keyboard.type('secret!')
    await expect.poll(() => inPage('/signin', 'pw.value')).toBe('secret!')
    await shot(p, '3-typing')
    await p.getByRole('button', { name: '자판' }).tap()
    await tap(100, 160)
    await shot(p, '4-select')
    await p.getByRole('option', { name: '부산' }).tap()
    await expect.poll(() => inPage('/signin', 'area.value')).toBe('부산')
    await tap(100, 220)
    await p.getByRole('dialog', { name: '날짜' }).getByLabel('날짜').fill('2001-02-03')
    await p.getByRole('button', { name: '확인' }).tap()
    await expect.poll(() => inPage('/signin', 'day.value')).toBe('2001-02-03')
    await tap(100, 340)
    await p.getByText('로그인할까요?').waitFor()
    await shot(p, '5-confirm')
    await p.getByRole('button', { name: '확인' }).tap()
    await expect.poll(() => inPage('/login', 'document.title')).toBe('login')
    await p.getByRole('button', { name: '에이전트에게 돌려주기' }).tap()
    expect(await waiting).toBe('handoff')
    await p.getByText('보기만 할 수 있어요').waitFor()
    await shot(p, '6-returned')
    const title = await app.evaluate(
      async (_e, a) => {
        const run = globalThis.pitterAgents.start(a.id)
        await globalThis.pitterAgents.act(run.id, { page: 'p1', action: { do: 'goto', url: a.url } })
        const r = await globalThis.pitterAgents.act(run.id, {
          page: 'p1',
          action: { do: 'evaluate', code: 'document.title' },
        })
        run.end()
        return String(r.receipt.value)
      },
      { id, url: `${site.url}/me` },
    )
    expect(title).toContain(encodeURIComponent('서하'))
    expect(errors).toEqual([])

    const [device] = await local<{ id: string }[]>('GET', '/api/v1/devices')
    await local('DELETE', `/api/v1/devices/${device!.id}`)
    // 화면이 끊기고 등록 화면으로 돌아간다.
    await p.getByText(/받은 링크를 열거나 코드를/).waitFor()
    expect(await p.getByRole('img', { name: 'login' }).count()).toBe(0)
    expect((await phone('POST', `/api/v1/browser/spaces/${id}/take`)).status).toBe(401)
  } finally {
    await browser.close()
  }
}, 60_000)
/** 눈으로 볼 때만 PITTER_SHOTS에 폴더를 준다. */
async function shot(p: Page, name: string) {
  if (process.env.PITTER_SHOTS) await p.screenshot({ path: join(process.env.PITTER_SHOTS, `${name}.png`) })
}
