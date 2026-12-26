import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { ExtensionAct, ExtensionBar, ExtensionList, ExtensionMenu, ExtensionPanel } from '@pitter/protocol'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'

// Chrome extensions. Uses only extensions made here and does not ask the web store.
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
    name: 'Test extension',
    version: '1.0',
    permissions: ['tabs', 'storage', 'scripting', 'contextMenus', 'sidePanel', 'declarativeNetRequest'],
    host_permissions: ['http://localhost/*'],
    background: { service_worker: 'worker.js' },
    content_scripts: [{ matches: ['http://localhost/*'], js: ['content.js'] }],
    action: { default_popup: 'popup.html', default_title: 'Test button' },
    options_page: 'options.html',
    side_panel: { default_path: 'panel.html' },
    declarative_net_request: { rule_resources: [{ id: 'r', enabled: true, path: 'rules.json' }] },
  }),
  'rules.json': JSON.stringify([
    { id: 1, action: { type: 'block' }, condition: { urlFilter: '/blocked', resourceTypes: ['xmlhttprequest'] } },
  ]),
  'worker.js': `
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'm', title: 'Test menu', contexts: ['page', 'action'] })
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
  'popup.html': '<meta charset=utf-8><body style="width:200px;height:120px">Popup</body>',
  'options.html': '<meta charset=utf-8><title>Options</title>Options page<script src=options.js></script>',
  'options.js': `chrome.storage.sync.set({ a: 1 }).then(() => chrome.storage.sync.get()).then((v) => { document.body.dataset.sync = JSON.stringify(v) })`,
  'panel.html': '<meta charset=utf-8><title>Side panel</title>Side panel content',
}

beforeAll(async () => {
  server = createServer((q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8')
    if (q.url === '/login') r.setHeader('set-cookie', 'who=me; Max-Age=3600')
    // The received value goes into the page, so keep it from being read as tags.
    const text = (v = '') => v.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    r.end(
      `<!doctype html><meta charset=utf-8><title>Page ${text(q.url)}</title><body>Page <i>${text(q.headers.cookie)}</i>`,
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
  // The last test has just restarted the app, so on CI quitting sometimes takes over 20 seconds. Quitting is covered by quit.test.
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

test('turning on moves logins and tabs to a disk session, loads the extension and runs it in pages', async () => {
  const tab = await open(`${url}/login`)
  expect(await act<ExtensionList>({ do: 'list', profile })).toEqual({ on: false, extensions: [] })
  await win.getByRole('button', { name: 'Browser menu' }).click()
  await win.getByRole('menuitem', { name: 'Extensions…' }).click()
  await shot('ext-off')
  await win.getByRole('button', { name: 'Use in this profile' }).click()
  await win.getByLabel('Add from Chrome Web Store').waitFor()
  await win.getByLabel('Add from Chrome Web Store').fill('anything')
  await win.getByRole('button', { name: 'Add', exact: true }).click()
  await win.getByText('Paste a Chrome Web Store link or').waitFor()
  await win.getByRole('button', { name: 'Load from folder…' }).click()
  await win.getByRole('checkbox', { name: 'Turn on Test extension' }).waitFor()
  await shot('ext-list')
  await win.getByRole('button', { name: 'Close extensions' }).click()
  await show(tab)
  const a = `${url}/a`
  await open(a)
  expect(await inPage(a, `document.querySelector('i').textContent`)).toBe('who=me')

  const list = await act<ExtensionList>({ do: 'list', profile })
  expect(list).toMatchObject({ on: true, extensions: [{ name: 'Test extension', enabled: true, loadError: null }] })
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

test('toolbar badge and popup, a tab opened by the extension, and its options page', async () => {
  const b = `${url}/b`
  const tab = (await pages()).find((p) => p.url === b)!.id
  expect((await bar(tab))?.actions).toMatchObject([
    { extensionId: id, title: 'Test button', hasPopup: true, badgeText: '' },
  ])
  expect(await ask(b, 'badge')).toBe('ok')
  expect((await bar(tab))?.actions[0]?.badgeText).toBe('7')

  await win.getByRole('button', { name: 'Extensions', exact: true }).click()
  await shot('ext-menu')
  await win.getByRole('button', { name: 'Test extension menu' }).click()
  await win.getByRole('menuitem', { name: 'Test menu' }).waitFor()
  await shot('ext-one')
  await win.getByRole('menuitem', { name: 'Pin to address bar' }).click()
  const button = win.getByRole('button', { name: 'Test button' })
  await expect.poll(() => button.innerText()).toBe('7')
  await shot('ext-pinned')
  await button.click()
  await expect
    .poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
    .toContain(`chrome-extension://${id}/popup.html`)
  // Pressing again while open closes it.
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

test('context menu and side panel', async () => {
  const b = `${url}/b`
  const tab = (await pages()).find((p) => p.url === b)!.id
  await show(tab)
  const menu = await act<ExtensionMenu>({ do: 'menu', profile, id, page: tab })
  const item = menu.groups[0]!.items[0]!
  expect(item.title).toBe('Test menu')
  expect(await act({ do: 'menuClick', token: menu.token, id, key: item.key })).toEqual({ ok: true })
  await expect.poll(() => ask(b, 'clicked')).toBe('m')

  expect(await ask(b, 'panel')).toBe('ok')
  await win.getByRole('button', { name: 'Test button' }).click()
  await win.getByRole('region', { name: 'Test extension' }).waitFor()
  expect(await act<ExtensionPanel[]>({ do: 'panels' })).toMatchObject([{ workspaceId: tab, name: 'Test extension' }])
  const at = `chrome-extension://${id}/panel.html`
  await expect.poll(() => inPage(at, 'document.body.innerText').catch(() => '')).toContain('Side panel content')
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

test('sees which extensions of another browser are already there, and says why one cannot be added', async () => {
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
    [id]: row('Test extension'),
    ['b'.repeat(32)]: row('Old format add-on', {}, 2),
    ['c'.repeat(32)]: row('Folder add-on', { location: 4 }),
    ['d'.repeat(32)]: row('Switched-off add-on', { disable_reasons: [1] }),
    ['e'.repeat(32)]: row('Preinstalled add-on', { was_installed_by_default: true }),
  }
  writeFileSync(join(chrome, 'Preferences'), JSON.stringify({ extensions: { settings } }))
  await win.getByRole('button', { name: 'Browser menu' }).click()
  await win.getByRole('menuitem', { name: 'Import from another browser…' }).click()
  await win.getByRole('checkbox', { name: 'Extensions', exact: true }).check()
  await win.getByRole('checkbox', { name: 'History', exact: true }).uncheck()
  await win.getByRole('checkbox', { name: 'Cookies and sign-ins' }).uncheck()
  await win.getByRole('button', { name: 'Import', exact: true }).click()
  await win.getByText('1 already added.').waitFor()
  await win.getByText('Old format add-on: Manifest V2 extensions are no longer supported').waitFor()
  await win.getByText('Folder add-on: Only Chrome Web Store extensions can be imported').waitFor()
  expect(await win.getByText(/Switched-off add-on|Preinstalled add-on/).count()).toBe(0)
  await shot('ext-import')
  await win.getByRole('button', { name: 'Close import' }).click()
}, 40_000)

test('does not turn on extensions for a profile when there is nothing to add', async () => {
  const chrome = join(dir, 'home', 'Library', 'Application Support', 'Google', 'Chrome', 'Default')
  writeFileSync(join(chrome, 'Preferences'), JSON.stringify({ extensions: { settings: {} } }))
  const other = await app.evaluate(() => globalThis.pitterBrowser.createProfile('Another').id)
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

test('shows permissions before adding and takes the answer', async () => {
  await app.evaluate(({ BrowserWindow }) => {
    const prompt = {
      requestId: 'r',
      kind: 'install',
      name: 'Unknown extension',
      iconDataUrl: null,
      profileLabel: 'Default profile',
      permissions: ['tabs', 'storage'],
      hostPermissions: ['<all_urls>'],
    }
    for (const w of BrowserWindow.getAllWindows())
      w.webContents.send('browserExtensions:installPromptRequested', prompt)
  })
  const dialog = win.getByRole('alertdialog', { name: 'Add Unknown extension?' })
  await dialog.getByText('Read and change data on all websites').waitFor()
  await dialog.getByText('Read your browsing history').waitFor()
  await shot('ext-prompt')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await dialog.waitFor({ state: 'detached' })
}, 40_000)

test('extensions survive clearing data and restarting with logins, and turning them off deletes their data', async () => {
  const b = `${url}/b`
  // Reading it again gets a new cookie.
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
