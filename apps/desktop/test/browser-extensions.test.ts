import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { ExtensionAct, ExtensionBar, ExtensionList, ExtensionMenu, ExtensionPanel } from '@pitter/protocol'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

// 크롬 확장 프로그램. 여기서 만든 확장만 쓰고, 웹 스토어에는 묻지 않는다.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let win: Page
let dir: string
let made: string
let server: Server
let url: string
let id = ''
const profile = 'default'

const FILES: Record<string, string> = {
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name: '시험 확장',
    version: '1.0',
    permissions: ['tabs', 'storage', 'scripting', 'contextMenus', 'sidePanel', 'declarativeNetRequest'],
    host_permissions: ['http://localhost/*'],
    background: { service_worker: 'worker.js' },
    content_scripts: [{ matches: ['http://localhost/*'], js: ['content.js'] }],
    action: { default_popup: 'popup.html', default_title: '시험 단추' },
    options_page: 'options.html',
    side_panel: { default_path: 'panel.html' },
    declarative_net_request: { rule_resources: [{ id: 'r', enabled: true, path: 'rules.json' }] },
  }),
  'rules.json': JSON.stringify([
    { id: 1, action: { type: 'block' }, condition: { urlFilter: '/blocked', resourceTypes: ['xmlhttprequest'] } },
  ]),
  'worker.js': `
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'm', title: '시험 메뉴', contexts: ['page', 'action'] })
})
chrome.contextMenus.onClicked.addListener((i) => chrome.storage.local.set({ clicked: i.menuItemId }))
chrome.runtime.onMessage.addListener((m, from, answer) => {
  ;(async () => {
    if (m === 'tabs') return answer((await chrome.tabs.query({})).map((t) => ({ url: t.url, active: t.active })))
    if (m === 'badge') { await chrome.action.setBadgeText({ text: '7', tabId: from.tab.id }); return answer('ok') }
    if (m === 'open') return answer((await chrome.tabs.create({ url: 'http://localhost:' + new URL(from.url).port + '/opened' })).id > 0)
    if (m === 'panel') { await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }); return answer('ok') }
    if (m === 'clicked') return answer((await chrome.storage.local.get('clicked')).clicked ?? null)
    answer('hi ' + from.tab.url)
  })()
  return true
})`,
  'content.js': `
document.documentElement.dataset.ext = 'on'
addEventListener('message', async (e) => {
  if (e.data?.ask) document.documentElement.dataset.answer = JSON.stringify(await chrome.runtime.sendMessage(e.data.ask))
})`,
  'popup.html': '<meta charset=utf-8><body style="width:200px;height:120px">팝업</body>',
  'options.html': '<meta charset=utf-8><title>설정</title>설정 화면<script src=options.js></script>',
  'options.js': `chrome.storage.sync.set({ a: 1 }).then(() => chrome.storage.sync.get()).then((v) => { document.body.dataset.sync = JSON.stringify(v) })`,
  'panel.html': '<meta charset=utf-8><title>옆 칸</title>옆 칸 내용',
}

beforeAll(async () => {
  server = createServer((q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8')
    if (q.url === '/login') r.setHeader('set-cookie', 'who=me; Max-Age=3600')
    // 받은 값을 페이지에 넣으므로 태그로 읽히지 않게 한다.
    const text = (v = '') => v.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    r.end(
      `<!doctype html><meta charset=utf-8><title>쪽 ${text(q.url)}</title><body>쪽 <i>${text(q.headers.cookie)}</i>`,
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  url = `http://localhost:${(server.address() as AddressInfo).port}`
  dir = mkdtempSync(join(tmpdir(), 'krill-browser-extensions-'))
  made = mkdtempSync(join(tmpdir(), 'krill-made-extension-'))
  mkdirSync(made, { recursive: true })
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(made, name), text)
  await start()
}, 60_000)
afterAll(async () => {
  // 마지막 시험이 앱을 막 다시 켠 뒤라, CI에서는 끝내기가 20초를 넘기기도 한다. 끝내기는 quit.test가 본다.
  const stuck = setTimeout(() => app?.process().kill('SIGKILL'), 12_000)
  await app?.close()
  clearTimeout(stuck)
  server?.close()
  for (const d of [dir, made]) rmSync(d, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

async function start() {
  app = await electron.launch({
    args: [main, '--lang=en'],
    env: { ...process.env, PITTER_USER_DATA: dir, PITTER_TEST_HIDDEN: '1', PITTER_TEST_CIPHER: '1' },
  })
  app.process().stderr?.on('data', (d: Buffer) => process.env.PITTER_SHOTS && process.stderr.write(d))
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, made)
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
}
const act = <T>(a: ExtensionAct) =>
  win.evaluate(
    (x) =>
      (
        window as unknown as { pitter: { extensions: { act(a: ExtensionAct): Promise<unknown> } } }
      ).pitter.extensions.act(x),
    a,
  ) as Promise<T>
const pages = () => app.evaluate(() => globalThis.pitterBrowser.snapshot().pages)
async function open(address: string) {
  const tab = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, address)
  await show(tab)
  return tab
}
async function show(tab: string) {
  await win.locator(`[data-tab="browser-${tab}"] [role=tab]`).click()
  await expect.poll(async () => (await pages()).find((p) => p.id === tab)?.loading, { timeout: 10_000 }).toBe(false)
}
const inPage = <T>(at: string, code: string): Promise<T> =>
  app.evaluate(
    async ({ webContents }, a) =>
      (await webContents
        .getAllWebContents()
        .find((w) => !w.isDestroyed() && w.getURL().startsWith(a.at))!
        .executeJavaScript(a.code, true)) as T,
    { at, code },
  )
const ask = async <T>(at: string, what: string): Promise<T> => {
  await inPage(at, `delete document.documentElement.dataset.answer; postMessage({ ask: ${JSON.stringify(what)} })`)
  let text: string | undefined
  await expect
    .poll(async () => (text = await inPage<string | undefined>(at, 'document.documentElement.dataset.answer')))
    .toBeTruthy()
  return JSON.parse(text!) as T
}
const shot = async (name: string) => {
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: `${process.env.PITTER_SHOTS}/${name}.png` })
}
const bar = (page: string) => act<ExtensionBar | null>({ do: 'bar', page })

test('켜면 로그인과 탭을 디스크 세션으로 옮기고, 확장을 불러와 페이지에서 돈다', async () => {
  const tab = await open(`${url}/login`)
  expect(await act<ExtensionList>({ do: 'list', profile })).toEqual({ on: false, extensions: [] })
  await win.getByRole('button', { name: 'Browser menu' }).click()
  await win.getByRole('menuitem', { name: 'Extensions…' }).click()
  await shot('ext-off')
  await win.getByRole('button', { name: 'Use in this profile' }).click()
  await win.getByLabel('Add from Chrome Web Store').waitFor()
  await win.getByLabel('Add from Chrome Web Store').fill('아무 말')
  await win.getByRole('button', { name: 'Add', exact: true }).click()
  await win.getByText('Paste a Chrome Web Store link or').waitFor()
  await win.getByRole('button', { name: 'Load from folder…' }).click()
  await win.getByRole('checkbox', { name: 'Turn on 시험 확장' }).waitFor()
  await shot('ext-list')
  await win.getByRole('button', { name: 'Close extensions' }).click()
  await show(tab)
  const a = `${url}/a`
  await open(a)
  expect(await inPage(a, `document.querySelector('i').textContent`)).toBe('who=me')

  const list = await act<ExtensionList>({ do: 'list', profile })
  expect(list).toMatchObject({ on: true, extensions: [{ name: '시험 확장', enabled: true, loadError: null }] })
  id = list.extensions[0]!.id

  const b = `${url}/b`
  await open(b)
  await expect.poll(() => inPage(b, 'document.documentElement.dataset.ext')).toBe('on')
  expect(await ask(b, 'hello')).toBe(`hi ${b}`)
  const tabs = await ask<{ url: string; active: boolean }[]>(b, 'tabs')
  expect(tabs.map((t) => t.url).sort()).toEqual([a, b, `${url}/login`].sort())
  expect(tabs.filter((t) => t.active).map((t) => t.url)).toEqual([b])
  expect(await inPage(b, `fetch('/blocked').then(() => 'ok', () => 'blocked')`)).toBe('blocked')
  expect(await inPage(b, `fetch('/fine').then(() => 'ok', () => 'blocked')`)).toBe('ok')
}, 60_000)

test('도구 막대의 배지와 팝업, 확장이 여는 탭과 설정 화면', async () => {
  const b = `${url}/b`
  const tab = (await pages()).find((p) => p.url === b)!.id
  expect((await bar(tab))?.actions).toMatchObject([
    { extensionId: id, title: '시험 단추', hasPopup: true, badgeText: '' },
  ])
  expect(await ask(b, 'badge')).toBe('ok')
  expect((await bar(tab))?.actions[0]?.badgeText).toBe('7')

  await win.getByRole('button', { name: 'Extensions', exact: true }).click()
  await shot('ext-menu')
  await win.getByRole('button', { name: '시험 확장 menu' }).click()
  await win.getByRole('menuitem', { name: '시험 메뉴' }).waitFor()
  await shot('ext-one')
  await win.getByRole('menuitem', { name: 'Pin to address bar' }).click()
  const button = win.getByRole('button', { name: '시험 단추' })
  await expect.poll(() => button.innerText()).toBe('7')
  await shot('ext-pinned')
  await button.click()
  await expect
    .poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
    .toContain(`chrome-extension://${id}/popup.html`)
  // 열린 채 다시 누르면 닫힌다.
  await button.click()
  await expect
    .poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
    .not.toContain(`chrome-extension://${id}/popup.html`)

  expect(await ask(b, 'open')).toBe(true)
  await expect.poll(async () => (await pages()).map((p) => p.url)).toContain(`${url}/opened`)

  expect(await act({ do: 'options', profile, id })).toEqual({ ok: true })
  const options = `chrome-extension://${id}/options.html`
  await expect.poll(async () => (await pages()).map((p) => p.url)).toContain(options)
  await expect.poll(() => inPage(options, 'document.body.dataset.sync')).toBe('{"a":1}')
}, 40_000)

test('우클릭 메뉴와 옆 칸', async () => {
  const b = `${url}/b`
  const tab = (await pages()).find((p) => p.url === b)!.id
  await show(tab)
  const menu = await act<ExtensionMenu>({ do: 'menu', profile, id, page: tab })
  const item = menu.groups[0]!.items[0]!
  expect(item.title).toBe('시험 메뉴')
  expect(await act({ do: 'menuClick', token: menu.token, id, key: item.key })).toEqual({ ok: true })
  await expect.poll(() => ask(b, 'clicked')).toBe('m')

  expect(await ask(b, 'panel')).toBe('ok')
  await win.getByRole('button', { name: '시험 단추' }).click()
  await win.getByRole('region', { name: '시험 확장' }).waitFor()
  expect(await act<ExtensionPanel[]>({ do: 'panels' })).toMatchObject([{ workspaceId: tab, name: '시험 확장' }])
  const at = `chrome-extension://${id}/panel.html`
  await expect.poll(() => inPage(at, 'document.body.innerText').catch(() => '')).toContain('옆 칸 내용')
  const placed = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().flatMap((w) =>
      w.contentView.children.map((v) => ({
        url: (v as Electron.WebContentsView).webContents?.getURL() ?? '',
        ...v.getBounds(),
      })),
    ),
  )
  const [beside, main] = [placed.find((v) => v.url === at)!, placed.find((v) => v.url === b)!]
  expect(beside.width).toBeGreaterThanOrEqual(355)
  expect(beside.x).toBeGreaterThan(main.x + main.width)
  await shot('ext-panel')
  await win.getByRole('button', { name: 'Close side panel' }).click()
  await expect
    .poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
    .not.toContain(at)
}, 40_000)

test('다른 브라우저에 깔린 것은 이미 있는지 보고, 받을 수 없으면 까닭을 알린다', async () => {
  const chrome = join(dir, 'home', 'Library', 'Application Support', 'Google', 'Chrome', 'Default')
  mkdirSync(chrome, { recursive: true })
  writeFileSync(join(chrome, 'History'), '')
  const row = (name: string, more: object = {}, version = 3) => ({
    location: 1,
    from_webstore: true,
    manifest: { name, manifest_version: version, update_url: 'https://clients2.google.com/service/update2/crx' },
    ...more,
  })
  const settings = {
    [id]: row('시험 확장'),
    ['b'.repeat(32)]: row('옛 형식', {}, 2),
    ['c'.repeat(32)]: row('폴더에서 온 것', { location: 4 }),
    ['d'.repeat(32)]: row('꺼 둔 것', { disable_reasons: [1] }),
    ['e'.repeat(32)]: row('딸려 온 것', { was_installed_by_default: true }),
  }
  writeFileSync(join(chrome, 'Preferences'), JSON.stringify({ extensions: { settings } }))
  await win.getByRole('button', { name: 'Browser menu' }).click()
  await win.getByRole('menuitem', { name: 'Import from another browser…' }).click()
  await win.getByRole('checkbox', { name: 'Extensions', exact: true }).check()
  await win.getByRole('checkbox', { name: 'History', exact: true }).uncheck()
  await win.getByRole('checkbox', { name: 'Cookies and sign-ins' }).uncheck()
  await win.getByRole('button', { name: 'Import', exact: true }).click()
  await win.getByText('1 already added.').waitFor()
  await win.getByText('옛 형식: Manifest V2 extensions are no longer supported').waitFor()
  await win.getByText('폴더에서 온 것: Only Chrome Web Store extensions can be imported').waitFor()
  expect(await win.getByText(/꺼 둔 것|딸려 온 것/).count()).toBe(0)
  await shot('ext-import')
  await win.getByRole('button', { name: 'Close import' }).click()
}, 40_000)

test('받을 확장이 없으면 프로필의 확장을 켜지 않는다', async () => {
  const chrome = join(dir, 'home', 'Library', 'Application Support', 'Google', 'Chrome', 'Default')
  writeFileSync(join(chrome, 'Preferences'), JSON.stringify({ extensions: { settings: {} } }))
  const other = await app.evaluate(() => globalThis.pitterBrowser.createProfile('다른 것').id)
  expect(await act({ do: 'import', profile: other, source: 'chrome', from: 'Default' })).toEqual({
    ok: true,
    installed: [],
    already: 0,
    skipped: [],
  })
  expect(await act({ do: 'list', profile: other })).toEqual({ on: false, extensions: [] })
  expect(await act({ do: 'import', profile: other, source: 'chrome', from: '../x' })).toMatchObject({ ok: false })
  expect(await act({ do: 'import', profile: other, source: 'safari', from: 'default' })).toMatchObject({ ok: false })
}, 40_000)

test('더하기 전에 권한을 보이고 답을 받는다', async () => {
  await app.evaluate(({ BrowserWindow }) => {
    const prompt = {
      requestId: 'r',
      kind: 'install',
      name: '남의 확장',
      iconDataUrl: null,
      profileLabel: 'Default profile',
      permissions: ['tabs', 'storage'],
      hostPermissions: ['<all_urls>'],
    }
    for (const w of BrowserWindow.getAllWindows())
      w.webContents.send('browserExtensions:installPromptRequested', prompt)
  })
  const dialog = win.getByRole('alertdialog', { name: 'Add 남의 확장?' })
  await dialog.getByText('Read and change data on all websites').waitFor()
  await dialog.getByText('Read your browsing history').waitFor()
  await shot('ext-prompt')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await dialog.waitFor({ state: 'detached' })
}, 40_000)

test('데이터를 지워도 확장은 남고, 다시 켜면 확장과 로그인이 그대로이며, 끄면 자료까지 사라진다', async () => {
  const b = `${url}/b`
  // 다시 읽으면 쿠키를 새로 받는다.
  await app.evaluate(() => {
    const all = globalThis.pitterBrowser.snapshot().pages.filter((p) => p.url.endsWith('/login'))
    for (const p of all) globalThis.pitterBrowser.closePage(p.id)
  })
  await inPage(b, `localStorage.setItem('k', 'v')`)
  await app.evaluate(() => globalThis.pitterBrowser.clearData())
  await expect.poll(() => inPage(b, 'document.cookie')).toBe('')
  await expect.poll(() => inPage(b, 'document.documentElement.dataset.ext')).toBe('on')
  expect(await ask(b, 'clicked')).toBe('m')
  expect(await inPage(b, `localStorage.getItem('k')`)).toBeNull()
  await open(`${url}/login`)

  await app.close()
  await start()
  const tab = (await pages()).find((p) => p.url === b)!.id
  await show(tab)
  await expect.poll(() => inPage(b, 'document.documentElement.dataset.ext')).toBe('on')
  expect(await inPage(b, 'document.cookie')).toBe('who=me')
  expect(await ask(b, 'hello')).toBe(`hi ${b}`)

  expect(await act({ do: 'use', profile, on: false })).toEqual({ ok: true })
  expect(await act<ExtensionList>({ do: 'list', profile })).toEqual({ on: false, extensions: [] })
  await show(tab)
  await expect.poll(() => inPage(b, 'document.cookie')).toBe('who=me')
  expect(await inPage(b, 'document.documentElement.dataset.ext ?? null')).toBeNull()
  expect(JSON.parse(readFileSync(join(dir, 'browser-extensions.json'), 'utf8'))).toEqual({
    partitions: {},
    enabled: {},
    pinned: {},
  })
  await app.close()
  await start()
  expect(readdirSync(join(dir, 'Partitions')).filter((n) => n.startsWith('pitter-browser-'))).toEqual([])
}, 60_000)
