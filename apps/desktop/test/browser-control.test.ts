import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { BrowserPageAction, BrowserSpaceView, CliBrowserAct } from '@pitter/protocol'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// Checks taking over and giving back in the built app. The window is hidden and data goes to a temporary folder.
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
    const { id } = agents.create({ name: 'Test' })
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
        (e: { code?: string }) => `error ${e.code}`,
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
/** Clicks as if it came from the operating system. */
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

test('taking over during nonstop clicking lets no later input through', async () => {
  for (let i = 0; i < 5; i++) {
    const { id, run } = await space()
    // Click back to back inside the app to leave no gap.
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

test('places only a taken-over page in the window, and detaches it on return so the agent goes on', async () => {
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
  // A run whose control changed is over.
  expect(await act(run, p1({ do: 'snapshot' }))).toBe('error user_in_control')
})

test('can start a new run in a space that was given back', async () => {
  const run = await app.evaluate(async (_e, url) => {
    const { pitterAgents: agents } = globalThis
    const { id } = agents.create({ name: 'Test' })
    const first = agents.start(id)
    await agents.act(first.id, { open: url })
    const text = String((await agents.act(first.id, { page: 'p1', action: { do: 'snapshot' } })).receipt.value)
    await agents.take(id)
    first.end()
    await agents.giveBack(id)
    return { run: agents.start(id).id, ref: /Press" \[ref=(\d+)\]/.exec(text)![1]! }
  }, `${site.url}/control`)
  expect(await act(run.run, p1({ do: 'click', target: `@${run.ref}` }))).toBe('error stale_ref')
  expect(await act(run.run, p1({ do: 'click', target: 'loc=css:#b' }))).toBe('ok')
  expect(await log()).toContain('click b')
})

test('asks the user about dialogs while the user is in control, and a click opens a popup', async () => {
  const { id, page } = await space()
  await agents('take', id)
  await place(page)
  await expect.poll(placed).toHaveLength(1)
  await press('/control', await center('a'))
  await expect.poll(() => inPage('/control', 'document.title')).toBe('answer true')
  expect(await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)).toEqual(['Continue?'])
  await press('/control', await center('w'))
  await expect.poll(async () => (await view(id)).pages.map((p) => p.title)).toEqual(['answer true', 'popup'])
  // The new window can be placed too.
  await place(`${id}-p2`)
  await expect.poll(placed).toEqual([`${site.url}/?t=popup`])
  expect((await view(id)).pages[0]!.site).toBe('127.0.0.1')
})

test('protection is lifted only while the user is in control', async () => {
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

test('pauses the space and waits for approval when a page the agent clicked asks for location', async () => {
  const { id, run } = await space()
  await act(run, p1({ do: 'click', target: 'loc=css:#g' }))
  await expect.poll(async () => (await view(id)).ask).toMatchObject({ kind: 'permission', what: ['geolocation'] })
  expect(await act(run, p1({ do: 'snapshot' }))).toBe('error waiting_approval')
  await app.evaluate((_e, i) => {
    const s = globalThis.pitterBrowser.snapshot().spaces.find((x) => x.id === i)!
    return globalThis.pitterAgents.answer(i, s.ask!.id, false)
  }, id)
  await expect.poll(() => inPage('/control', 'document.title')).toBe('location 1')
  // Does not ask again about what was denied.
  await inPage('/control', `document.title = 'x'; document.getElementById('g').click()`)
  await expect.poll(() => inPage('/control', 'document.title')).toBe('location 1')
  expect((await view(id)).state).toBe('agent')
})

test('an old page closing late does not delete the new page when a sleeping page is reopened at once', async () => {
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
      // Wait until every closing event of the old page has arrived.
      await new Promise((r) => setTimeout(r, 500))
    },
    { id, page },
  )
  expect((await view(id)).pages.map((p) => p.id)).toEqual([page])
})

test('can take over and give back even if the server of a sleeping page does not answer', async () => {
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
    // The address stays while it is opening.
    expect((await view(id)).pages[0]).toMatchObject({ url: `${site.url}/control`, loading: true })
    await agents('giveBack', id)
    expect(Date.now() - at).toBeLessThan(5000)
    expect((await view(id)).state).toBe('agent')
    // The agent can use the page right after getting it back.
    const next = await app.evaluate((_e, i) => globalThis.pitterAgents.start(i).id, id)
    expect(await act(next, p1({ do: 'goto', url: `${site.url}/?t=next` }))).toBe('ok')
    expect(await act(next, p1({ do: 'evaluate', code: 'document.title' }))).toBe('next')
  } finally {
    site.stalled.clear()
  }
})

test('late events of an old page do not overwrite the state of the new page', async () => {
  const { id, page } = await space()
  site.stalled.add('/control')
  try {
    await app.evaluate(
      async ({ webContents }, a) => {
        const old = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/control'))!
        // Closing takes long on a busy computer.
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

test('copy buttons work in a taken-over space', async () => {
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

test('shows login and permission questions over the page in a taken-over space, and drops them on return', async () => {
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
  await expect.poll(async () => (await view(id)).pages.find((p) => p.id === page)?.title).toBe('Secret')
})
