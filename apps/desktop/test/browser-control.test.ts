import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { BrowserPageAction, BrowserSpaceView, CliBrowserAct } from '@pitter/protocol'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// 빌드한 앱에서 가져오기와 돌려주기를 확인한다. 창은 숨기고 데이터는 임시 폴더에 둔다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let userData: string
let site: Awaited<ReturnType<typeof startSite>>

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'krill-browser-test-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  app.context().on('dialog', () => {})
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  await app.evaluate(({ dialog }) => {
    const asked: string[] = []
    Object.assign(globalThis, { asked })
    dialog.showMessageBox = (async (_w: unknown, o: Electron.MessageBoxOptions) => {
      asked.push(o.message)
      return { response: 0, checkboxChecked: false }
    }) as unknown as typeof dialog.showMessageBox
  })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)
afterEach(() =>
  app.evaluate(async () => {
    for (const s of globalThis.pitterBrowser.snapshot().spaces) await globalThis.pitterAgents.finish(s.id)
  }),
)

async function space(path = '/control') {
  const { id, run } = await app.evaluate(async (_e, url) => {
    const { pitterAgents: agents } = globalThis
    const { id } = agents.create({ name: '시험' })
    const run = agents.start(id).id
    await agents.act(run, { open: url })
    return { id, run }
  }, `${site.url}${path}`)
  return { id, run, page: `${id}-p1` }
}
const act = (run: string, input: CliBrowserAct) =>
  app.evaluate(
    (_e, a) =>
      globalThis.pitterAgents.act(a.run, a.input).then(
        (r) => String(r.receipt.value ?? 'ok'),
        (e: { code?: string }) => `오류 ${e.code}`,
      ),
    { run, input },
  )
const p1 = (action: BrowserPageAction): CliBrowserAct => ({ page: 'p1', action })
const agents = (what: 'take' | 'giveBack', id: string) =>
  app.evaluate((_e, a) => globalThis.pitterAgents[a.what](a.id), { what, id })
const view = (id: string) =>
  app.evaluate((_e, i): BrowserSpaceView => globalThis.pitterBrowser.snapshot().spaces.find((s) => s.id === i)!, id)
const inPage = <T>(url: string, code: string) =>
  app.evaluate(
    async ({ webContents }, a) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes(a.url))!
      return (await wc.executeJavaScript(a.code)) as T
    },
    { url, code },
  )
const log = () => inPage<string[]>('/control', 'log')
const place = (page: string) =>
  win.evaluate(`window.pitter.browser.place(${JSON.stringify(page)}, { x: 300, y: 200, width: 700, height: 500 })`)
const placed = () =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.getTitle() !== 'Pitter browser')!
      .contentView.children.flatMap((v) => {
        const wc = (v as Electron.WebContentsView).webContents
        return wc ? [wc.getURL()] : []
      }),
  )
/** 운영체제에서 온 것처럼 누른다. */
const press = (url: string, at: { x: number; y: number }) =>
  app.evaluate(
    ({ webContents }, a) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes(a.url))!
      wc.focus()
      for (const type of ['mouseDown', 'mouseUp'] as const)
        wc.sendInputEvent({ type, ...a.at, button: 'left', clickCount: 1 })
    },
    { url, at },
  )
const center = (id: string) =>
  inPage<{ x: number; y: number }>(
    '/control',
    `(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`,
  )

test('쉬지 않고 누르는 중에 가져오면 이후 입력이 하나도 들어가지 않는다', async () => {
  for (let i = 0; i < 5; i++) {
    const { id, run } = await space()
    // 앱 안에서 바로 이어 눌러 틈을 없앤다.
    const count = await app.evaluate(
      async ({ webContents }, a) => {
        const { pitterAgents } = globalThis
        const actions = [
          { do: 'click', target: 'loc=css:#b' },
          { do: 'press', keys: 'a', target: 'loc=css:#i' },
          { do: 'drag', from: 'loc=css:#d', to: 'loc=css:#b' },
        ] as const
        let stop = ''
        const loop = (async () => {
          for (let n = 0; !stop; n++)
            await pitterAgents.act(a.run, { page: 'p1', action: actions[n % 3]! }).catch((e: { code: string }) => {
              stop = e.code
            })
        })()
        await new Promise((r) => setTimeout(r, 400 + a.i * 37))
        const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('/control'))!
        await pitterAgents.take(a.id)
        const read = () => wc.executeJavaScript('log.length') as Promise<number>
        const before = await read()
        await loop
        await new Promise((r) => setTimeout(r, 500))
        return { stop, before, after: await read() }
      },
      { id, run, i },
    )
    expect(count.stop).toBe('user_in_control')
    expect(count.before).toBeGreaterThan(0)
    expect(count.after).toBe(count.before)
    await app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)
  }
}, 60_000)

test('가져온 페이지만 창에 놓이고, 돌려주면 바로 떼어 에이전트가 이어서 쓴다', async () => {
  const { id, run, page } = await space()
  await place(page)
  expect(await placed()).toEqual([])
  await agents('take', id)
  await place(page)
  await expect.poll(placed).toEqual([`${site.url}/control`])
  expect(await inPage('/control', '[innerWidth, innerHeight]')).toEqual([700, 500])
  await press('/control', await center('b'))
  await expect.poll(log).toContain('click b')
  await agents('giveBack', id)
  expect(await placed()).toEqual([])
  await expect.poll(() => inPage('/control', '[innerWidth, innerHeight]')).toEqual([1280, 800])
  // 제어권이 바뀐 실행은 끝난 것이다.
  expect(await act(run, p1({ do: 'snapshot' }))).toBe('오류 user_in_control')
})

test('돌려받은 공간에서 새 실행을 시작할 수 있다', async () => {
  const run = await app.evaluate(async (_e, url) => {
    const { pitterAgents: agents } = globalThis
    const { id } = agents.create({ name: '시험' })
    const first = agents.start(id)
    await agents.act(first.id, { open: url })
    const text = String((await agents.act(first.id, { page: 'p1', action: { do: 'snapshot' } })).receipt.value)
    await agents.take(id)
    first.end()
    await agents.giveBack(id)
    return { run: agents.start(id).id, ref: /누르기" \[ref=(\d+)\]/.exec(text)![1]! }
  }, `${site.url}/control`)
  expect(await act(run.run, p1({ do: 'click', target: `@${run.ref}` }))).toBe('오류 stale_ref')
  expect(await act(run.run, p1({ do: 'click', target: 'loc=css:#b' }))).toBe('ok')
  expect(await log()).toContain('click b')
})

test('사용자가 조작하는 동안 경고 창은 사용자에게 묻고, 누르면 팝업이 열린다', async () => {
  const { id, page } = await space()
  await agents('take', id)
  await place(page)
  await expect.poll(placed).toHaveLength(1)
  await press('/control', await center('a'))
  await expect.poll(() => inPage('/control', 'document.title')).toBe('답 true')
  expect(await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)).toEqual(['계속할까요?'])
  await press('/control', await center('w'))
  await expect.poll(async () => (await view(id)).pages.map((p) => p.title)).toEqual(['답 true', 'popup'])
  // 새 창도 놓을 수 있다.
  await place(`${id}-p2`)
  await expect.poll(placed).toEqual([`${site.url}/?t=popup`])
  expect((await view(id)).pages[0]!.site).toBe('127.0.0.1')
})

test('보호는 사용자가 조작하는 동안에만 풀린다', async () => {
  const { id } = await space('/pickers')
  const blocked = () =>
    inPage<boolean>(
      '/pickers',
      `(() => { const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); document.querySelector('select').dispatchEvent(e); return e.defaultPrevented })()`,
    )
  expect(await blocked()).toBe(true)
  await agents('take', id)
  expect(await blocked()).toBe(false)
  await agents('giveBack', id)
  expect(await blocked()).toBe(true)
})

test('에이전트가 누른 페이지가 위치를 물으면 공간을 멈추고 승인을 기다린다', async () => {
  const { id, run } = await space()
  await act(run, p1({ do: 'click', target: 'loc=css:#g' }))
  await expect.poll(async () => (await view(id)).ask).toMatchObject({ kind: 'permission', what: ['geolocation'] })
  expect(await act(run, p1({ do: 'snapshot' }))).toBe('오류 waiting_approval')
  await app.evaluate((_e, i) => {
    const s = globalThis.pitterBrowser.snapshot().spaces.find((x) => x.id === i)!
    return globalThis.pitterAgents.answer(i, s.ask!.id, false)
  }, id)
  await expect.poll(() => inPage('/control', 'document.title')).toBe('위치 1')
  // 거절한 것을 다시 묻지 않는다.
  await inPage('/control', `document.title = 'x'; document.getElementById('g').click()`)
  await expect.poll(() => inPage('/control', 'document.title')).toBe('위치 1')
  expect((await view(id)).state).toBe('agent')
})

test('재운 페이지를 바로 다시 열어도, 늦게 닫힌 옛 페이지가 새 페이지를 지우지 않는다', async () => {
  const { id, page } = await space()
  await app.evaluate(
    async (_e, a) => {
      const agents = globalThis.pitterAgents as unknown as {
        drop(id: string): void
        spaces: Map<string, { run?: unknown }>
        take(id: string): Promise<void>
      }
      delete agents.spaces.get(a.id)!.run
      agents.drop(a.page)
      globalThis.pitterBrowser.sleepSpace(a.id)
      await agents.take(a.id)
      // 옛 페이지가 닫힌 알림이 다 올 때까지 둔다.
      await new Promise((r) => setTimeout(r, 500))
    },
    { id, page },
  )
  expect((await view(id)).pages.map((p) => p.id)).toEqual([page])
})

test('쉬던 페이지의 서버가 답하지 않아도 가져왔다가 돌려줄 수 있다', async () => {
  const { id, page } = await space()
  await app.evaluate(
    (_e, a) => {
      const agents = globalThis.pitterAgents as unknown as {
        drop(id: string): void
        spaces: Map<string, { run?: unknown }>
      }
      delete agents.spaces.get(a.id)!.run
      agents.drop(a.page)
      globalThis.pitterBrowser.sleepSpace(a.id)
    },
    { id, page },
  )
  site.stalled.add('/control')
  try {
    const at = Date.now()
    await agents('take', id)
    // 주소는 여는 동안에도 남는다.
    expect((await view(id)).pages[0]).toMatchObject({ url: `${site.url}/control`, loading: true })
    await agents('giveBack', id)
    expect(Date.now() - at).toBeLessThan(5000)
    expect((await view(id)).state).toBe('agent')
    // 돌려받은 에이전트가 그 페이지를 바로 쓴다.
    const next = await app.evaluate((_e, i) => globalThis.pitterAgents.start(i).id, id)
    expect(await act(next, p1({ do: 'goto', url: `${site.url}/?t=next` }))).toBe('ok')
    expect(await act(next, p1({ do: 'evaluate', code: 'document.title' }))).toBe('next')
  } finally {
    site.stalled.clear()
  }
})

test('늦게 닫히는 옛 페이지의 알림이 새로 연 페이지의 상태를 덮지 않는다', async () => {
  const { id, page } = await space()
  site.stalled.add('/control')
  try {
    await app.evaluate(
      async ({ webContents }, a) => {
        const old = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/control'))!
        // 바쁜 컴퓨터에서는 닫히는 데 오래 걸린다.
        const close = old.close.bind(old)
        old.close = () => void setTimeout(close, 200)
        const stopped = new Promise<void>((r) => old.once('did-stop-loading', () => r()))
        void old.executeJavaScript(
          "const f = document.createElement('iframe'); f.srcdoc = 'x'; document.body.append(f)",
        )
        await stopped
        const agents = globalThis.pitterAgents as unknown as {
          drop(id: string): void
          spaces: Map<string, { run?: unknown }>
        }
        delete agents.spaces.get(a.id)!.run
        agents.drop(a.page)
        globalThis.pitterBrowser.sleepSpace(a.id)
      },
      { id, page },
    )
    await agents('take', id)
    expect((await view(id)).pages[0]).toMatchObject({ url: `${site.url}/control`, loading: true })
    await agents('giveBack', id)
  } finally {
    site.stalled.clear()
  }
})

test('가져온 공간에서는 복사 버튼을 쓸 수 있다', async () => {
  const { id, page } = await space()
  const state = () =>
    inPage<string>('/control', "navigator.permissions.query({ name: 'clipboard-write' }).then((r) => r.state)")
  expect(await state()).not.toBe('granted')
  await agents('take', id)
  await place(page)
  expect(await state()).toBe('granted')
  await agents('giveBack', id)
  expect(await state()).not.toBe('granted')
})

test('가져온 공간의 로그인과 권한 물음은 페이지 위에 뜨고, 돌려주면 거둔다', async () => {
  const { id, page } = await space()
  await agents('take', id)
  await place(page)
  const asked = async () => (await view(id)).pages.find((p) => p.id === page)?.prompt
  await inPage('/control', 'navigator.geolocation.getCurrentPosition(() => 0, () => 0); 0')
  await expect.poll(asked).toMatchObject({ kind: 'permission', what: ['geolocation'] })
  await agents('giveBack', id)
  await expect.poll(asked).toBeUndefined()
  await agents('take', id)
  await place(page)
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.page, a.url), { page, url: `${site.url}/secret` })
  await expect.poll(asked).toMatchObject({ kind: 'auth', from: site.url })
  const ask = (await asked())!
  await app.evaluate(
    (_e, a) =>
      globalThis.pitterBrowser.act(a.page, { do: 'answer', id: a.ask, ok: true, user: 'kim', password: '열쇠' }),
    { page, ask: ask.id },
  )
  await expect.poll(async () => (await view(id)).pages.find((p) => p.id === page)?.title).toBe('비밀')
})
