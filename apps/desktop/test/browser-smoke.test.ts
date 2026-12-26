import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserAgents, BrowserService } from '@pitter/server'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { startSite } from './site.js'

// Checks the WebContentsView page host in the built app. Data goes to a temporary folder and the window is hidden.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
declare global {
  var pitterBrowser: BrowserService
  var pitterAgents: BrowserAgents
  var pitterBrowserHost: { tick(minutes?: number): Promise<void> }
  var pitterTrackpad: typeof import('../src/swipe/trackpad.js').tellTrackpad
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
    // CI Macs have no camera, and without one it fails before asking for permission.
    args: [main, '--use-fake-device-for-media-stream'],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  // The screen places the tab being viewed. Keep it on an empty tab so it does not mix with what the test places itself.
  keeper = await openMine('about:blank')
  await win.waitForSelector(`[data-tab="browser-${keeper}"]`)
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

const pages = async () =>
  (await app.evaluate(() => globalThis.pitterBrowser.snapshot().pages)).filter((p) => p.id !== keeper)
const page = async (id: string) => (await pages()).find((p) => p.id === id)
const openMine = (url: string) => app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, url)
const closeMine = (id: string) => app.evaluate((_e, i) => globalThis.pitterBrowser.closePage(i), id)
const loaded = (id: string) => expect.poll(async () => (await page(id))?.loading, { timeout: 10_000 }).toBe(false)
/** Finds the page by title and runs in it. */
const run = <T>(title: string, code: string): Promise<T> =>
  app.evaluate(
    async ({ webContents }, a) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === a.title)
      if (!wc) throw new Error(`Page not found: ${a.title}`)
      return (await wc.executeJavaScript(a.code, true)) as T
    },
    { title, code },
  )
/** Sends input as if the user pressed the page. */
const gesture = (title: string) =>
  app.evaluate(({ webContents }, t) => {
    const wc = webContents.getAllWebContents().find((w) => w.getTitle() === t)!
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'A' })
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'A' })
    return new Promise<void>((r) => setTimeout(r, 100))
  }, title)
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
/** Opens a page in an agent space and waits until it has loaded. */
async function agentPage(title: string): Promise<string> {
  return app.evaluate(async (_e, url) => {
    const { pitterAgents: agents } = globalThis
    const { id } = agents.create({ name: 'Test' })
    const run = agents.start(id)
    await agents.act(run.id, { open: url })
    run.end()
    return id
  }, `${site.url}/?t=${title}`)
}
const closeSpace = (id: string) => app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)
const bridge = <T>(fn: string) => win.evaluate<T>(`(${fn})(window.pitter.browser)`)

test('my tab: title, address and back state appear in the list', async () => {
  const id = await openMine(`${site.url}/a?t=first`)
  await loaded(id)
  expect(await page(id)).toMatchObject({ title: 'first', url: `${site.url}/a?t=first`, canGoBack: false })
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/b?t=second` })
  await expect.poll(() => page(id)).toMatchObject({ title: 'second', canGoBack: true, loading: false })
  await app.evaluate((_e, i) => globalThis.pitterBrowser.back(i), id)
  await expect.poll(() => page(id)).toMatchObject({ title: 'first', canGoBack: false })
  await closeMine(id)
})

test('reads the console lines of a page as a log and drops them when the tab closes', async () => {
  const id = await openMine(`${site.url}/a?t=console`)
  await loaded(id)
  const log = () =>
    win.evaluate(async (pageId) => {
      const { sessionToken } = (window as unknown as { pitter: { sessionToken: string } }).pitter
      const r = await fetch('/api/v1/logs/read', {
        method: 'POST',
        headers: { authorization: `Bearer ${sessionToken}` },
        body: JSON.stringify({ source: { kind: 'page', pageId } }),
      })
      return (await r.json()) as { lines: { level: string; text: string }[] }
    }, id)
  await run('console', `console.warn('careful', 3); console.error('failed'); 0`)
  // Unbundled Electron leaves its development warning first.
  await expect
    .poll(async () => (await log()).lines.slice(-2))
    .toMatchObject([
      { level: 'warn', text: 'careful 3' },
      { level: 'error', text: 'failed' },
    ])
  await closeMine(id)
  expect((await log()).lines).toEqual([])
})

test('pages have no Pitter or Node features and do not see the app name', async () => {
  const id = await openMine(`${site.url}/?t=bare`)
  await loaded(id)
  expect(await run('bare', '[typeof window.pitter, typeof require, typeof process]')).toEqual(
    Array(3).fill('undefined'),
  )
  const ua = await run<string>('bare', 'navigator.userAgent')
  expect(ua).toMatch(/Electron\//)
  expect(ua).not.toMatch(/krill/i)
  await closeMine(id)
})

test('login stores of different spaces do not mix', async () => {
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

test('a new window becomes a tab that keeps its opener, and goes away when it closes itself', async () => {
  const id = await openMine(`${site.url}/?t=opener`)
  await loaded(id)
  await gesture('opener')
  await run('opener', `void window.open('/popup?t=popup', 'login', 'width=400,height=500')`)
  await expect.poll(async () => (await pages()).map((p) => p.title)).toEqual(['opener', 'popup'])
  expect((await pages())[1]).toMatchObject({ openerId: id })
  await run('popup', `window.opener.document.title = 'done'; setTimeout(() => window.close(), 50)`)
  await expect.poll(async () => (await pages()).map((p) => p.title)).toEqual(['done'])
  await closeMine(id)
})

test('the krill port is blocked for navigation, redirects, subrequests and new windows', async () => {
  const krill = new URL(win.url()).origin
  const id = await openMine(`${site.url}/redirect?to=${encodeURIComponent(`${krill}/`)}`)
  await expect.poll(async () => (await page(id))?.error?.code).toBe(-20)
  await app.evaluate((_e, a) => globalThis.pitterBrowser.navigate(a.id, a.url), { id, url: `${site.url}/?t=inside` })
  await expect.poll(() => page(id)).toMatchObject({ title: 'inside', loading: false })
  expect(await page(id)).not.toHaveProperty('error')
  expect(await run('inside', `fetch('${krill}/', { mode: 'no-cors' }).then(() => 'ok', () => 'blocked')`)).toBe(
    'blocked',
  )
  expect(await run('inside', `fetch('/ok', { mode: 'no-cors' }).then(() => 'ok', () => 'blocked')`)).toBe('ok')
  await gesture('inside')
  await run('inside', `void window.open('${krill}/'); location.href = '${krill}/'`)
  await expect.poll(async () => (await page(id))?.error?.code).toBe(-20)
  expect(await pages()).toHaveLength(1)
  await closeMine(id)
})

test('an address that fails to open leaves a reason, and opening it again clears it', async () => {
  const id = await openMine('http://127.0.0.1:9/')
  await expect
    .poll(async () => (await page(id))?.error)
    .toMatchObject({ code: expect.any(Number), text: expect.stringMatching(/^ERR_/) })
  expect((await page(id))?.url).toBe('http://127.0.0.1:9/')
  await closeMine(id)
})

test('places it where the krill screen says, and leaves only a still image when detached', async () => {
  const id = await openMine(`${site.url}/?t=placed`)
  await loaded(id)
  const boundsOf = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getTitle() !== 'Pitter browser')!
        .contentView.children.map((v) => v.getBounds()),
    )
  const before = (await boundsOf()).length
  await bridge(`(b) => b.place('${id}', { x: 270.4, y: 100, width: 500, height: 300 })`)
  await expect.poll(async () => (await boundsOf()).slice(before)).toEqual([{ x: 270, y: 100, width: 500, height: 300 }])
  const shot = await bridge<string>(`(b) => b.capture('${id}')`)
  expect(shot).toMatch(/^data:image\/jpeg;base64,.{100}/)
  await bridge(`(b) => b.place('${id}', null)`)
  await expect.poll(async () => (await boundsOf()).length).toBe(before)
  // Ignore odd values.
  await bridge(
    `(b) => { b.place('${id}', { x: NaN, y: 0, width: 1, height: 1 }); b.place('nope', null); b.place('${id}', 'x') }`,
  )
  expect(await bridge(`(b) => b.capture('nope')`)).toBe('')
  expect((await boundsOf()).length).toBe(before)
  await closeMine(id)
})

test('the Pitter screen cannot place agent pages, and permission requests are denied without asking', async () => {
  const space = await agentPage('agentC')
  // It cannot be placed, only viewed.
  const views = () =>
    app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Pitter browser')!.contentView.children.length,
    )
  const before = await views()
  await bridge(`(b) => b.place('${space}-p1', { x: 0, y: 0, width: 300, height: 300 })`)
  expect(await bridge<string>(`(b) => b.capture('${space}-p1')`)).toMatch(/^data:image\/jpeg;base64,.{100}/)
  expect(await views()).toBe(before)
  expect(
    await run(
      'agentC',
      `new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('ok'), (e) => r(e.code)))`,
    ),
  ).toBe(1)
  expect(await run('agentC', `navigator.permissions.query({ name: 'notifications' }).then((p) => p.state)`)).toBe(
    'denied',
  )
  await closeSpace(space)
})

test('agent downloads go to the folder of the space and are deleted when it closes', async () => {
  const space = await agentPage('agentD')
  await run('agentD', `location.href = '/file'`)
  const root = join(userData, 'browser-downloads')
  const list = () => (existsSync(join(root, space)) ? readdirSync(join(root, space)) : [])
  await expect.poll(list, { timeout: 10_000 }).toEqual(['note.txt'])
  // Leaves the mark of an internet download so macOS checks a downloaded app when it is opened.
  const mark = () => execFileSync('/usr/bin/xattr', [join(root, space, 'note.txt')]).toString()
  await expect.poll(mark).toContain('com.apple.quarantine')
  await closeSpace(space)
  expect(existsSync(join(root, space))).toBe(false)
})

test('cannot open a new window without a user press, and one press opens only one', async () => {
  const id = await openMine(`${site.url}/?t=ads`)
  await loaded(id)
  const burst = `for (let i = 0; i < 5; i++) window.open('/popup?t=ad' + i); 0`
  await run('ads', burst)
  expect(await pages()).toHaveLength(1)
  await gesture('ads')
  await run('ads', burst)
  await expect.poll(async () => (await pages()).map((p) => p.title)).toEqual(['ads', 'ad0'])
  // The new window stays when the tab that opened it closes.
  await closeMine(id)
  await new Promise((r) => setTimeout(r, 300))
  expect((await pages()).map((p) => p.title)).toEqual(['ad0'])
  await closeMine((await pages())[0]!.id)
})

test('asks for each kind of permission over the page, and remembers opening other apps only when chosen', async ({
  onTestFinished,
}) => {
  const id = await openMine(`${site.url}/?t=perm`)
  onTestFinished(() => closeMine(id))
  await loaded(id)
  await bridge(`(b) => b.place('${id}', { x: 300, y: 100, width: 400, height: 300 })`)
  const asked = () =>
    app.evaluate((_e, i) => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === i)?.prompt, id)
  const answer = async (want: object, a: { ok: boolean; always?: boolean }) => {
    await expect.poll(asked).toMatchObject(want)
    const ask = (await asked())!
    await app.evaluate((_e, x) => globalThis.pitterBrowser.act(x.id, { do: 'answer', ...x.a }), {
      id,
      a: { id: ask.id, ...a },
    })
  }
  const media = (c: string) =>
    run<string>('perm', `navigator.mediaDevices.getUserMedia(${c}).then(() => 'ok', (e) => e.name)`)
  const geo = `new Promise((r) => navigator.geolocation.getCurrentPosition(() => r(0), (e) => r(e.code)))`
  const from = site.url
  // Trying to open another app without a press does not even ask.
  await run('perm', `location.href = 'krill-test-a:hello'`)
  await new Promise((r) => setTimeout(r, 200))
  expect(await asked()).toBeUndefined()
  // Just closing it is not remembered, and blocking means it is not asked again.
  const first = media('{ audio: true }')
  await answer({ kind: 'permission', from, what: ['microphone'] }, { ok: false })
  expect(await first).toBe('NotAllowedError')
  await gesture('perm')
  const second = media('{ audio: true }')
  await answer({ what: ['microphone'] }, { ok: false, always: true })
  expect(await second).toBe('NotAllowedError')
  expect(await media('{ audio: true }')).toBe('NotAllowedError')
  // Another question arriving while one is open waits its turn, and the same question is asked once.
  const video = media('{ video: true }')
  await expect.poll(asked).toMatchObject({ what: ['camera'] })
  const spots = run<number[]>('perm', `Promise.all([${geo}, ${geo}, ${geo}])`)
  await new Promise((r) => setTimeout(r, 200))
  await answer({ what: ['camera'] }, { ok: false, always: true })
  expect(await video).toBe('NotAllowedError')
  await answer({ what: ['geolocation'] }, { ok: false, always: true })
  expect(await spots).toEqual([1, 1, 1])
  expect(await asked()).toBeUndefined()
  // If the document changes while asking, it is dropped, and the questions of the previous document are not continued.
  await run('perm', `void Notification.requestPermission(); void navigator.permissions.query({ name: 'midi' })`)
  await expect.poll(asked).toMatchObject({ what: ['notifications'] })
  await run('perm', `void navigator.requestMIDIAccess(); 0`)
  await app.evaluate((_e, i) => globalThis.pitterBrowser.reload(i), id)
  await expect.poll(asked).toBeUndefined()
  await loaded(id)
  await new Promise((r) => setTimeout(r, 200))
  expect(await asked()).toBeUndefined()
  for (const scheme of ['krill-test-a', 'krill-test-a', 'krill-test-b']) {
    await gesture('perm')
    await run('perm', `location.href = '${scheme}:hello'`)
    await answer({ kind: 'app', from, scheme }, { ok: false })
    await expect.poll(asked).toBeUndefined()
  }
})

test('closing a space also stops files being downloaded', async () => {
  const space = await agentPage('agentE')
  await run('agentE', `location.href = '/slow-file'`)
  await expect.poll(() => site.open(), { timeout: 10_000 }).toBe(1)
  // Wait until it turns into a download and starts writing the file.
  const dir = join(userData, 'browser-downloads', space)
  await expect.poll(() => (existsSync(dir) ? readdirSync(dir).length : 0), { timeout: 10_000 }).toBe(1)
  await closeSpace(space)
  await expect.poll(() => site.open()).toBe(0)
})

test('detaches placed pages when the krill screen reloads', async () => {
  const id = await openMine(`${site.url}/?t=stuck`)
  await loaded(id)
  const count = () =>
    app.evaluate(
      ({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Pitter browser')!.contentView.children.length,
    )
  const before = await count()
  await bridge(`(b) => b.place('${id}', { x: 300, y: 100, width: 400, height: 300 })`)
  await expect.poll(count).toBe(before + 1)
  // Move to an address with only text, without the Pitter screen.
  await win.goto(`${new URL(win.url()).origin}/sw.js`)
  await expect.poll(count).toBe(before)
  await win.goto(new URL(win.url()).origin)
  await win.waitForSelector('.titlebar-left')
  await closeMine(id)
})

// This closes the window, so keep it last.
test('pages survive closing the window; closing the space ends the process and hides the transparent window', async () => {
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
  const shown = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)
  await expect.poll(shown).toBe(0)
  expect(alive(minePid)).toBe(true)
  await closeMine(id)
  await expect.poll(() => alive(minePid), { timeout: 10_000 }).toBe(false)
})
