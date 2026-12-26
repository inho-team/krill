// Shared code for the stage 0 tests (throwaway code). Runs only in a temporary data folder.
import { app, BrowserWindow, WebContentsView } from 'electron'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function withTimeout(promise, ms, label) {
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: did not finish within ${ms}ms`)), ms)
  })
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer))
}

export async function waitFor(fn, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await fn()) return true
    await sleep(50)
  }
  return false
}

let failed = 0
export function check(name, ok, info = '') {
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ` ${info}` : ''}`)
}
export const info = (name, value) => console.log(`INFO ${name} ${value}`)

/** Checks the name and location and deletes only this test's temporary folder. */
function removeProbeDir(dir) {
  const ok = dirname(realpathSync(dir)) === realpathSync(tmpdir()) && basename(dir).startsWith('krill-browser-probe-')
  console.log(`To clean up: ${dir}`)
  if (!ok) throw new Error(`Not deleted because it is not a test folder: ${dir}`)
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}

/** Wraps a test. Waiting for ready at the ESM top level hangs, so it takes a callback. */
export function runProbe(main, { accessory = true } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-browser-probe-'))
  app.setName('krill-browser-probe')
  app.setPath('userData', dataDir)
  if (accessory) app.setActivationPolicy?.('accessory')
  app.on('window-all-closed', () => {})
  app.on('quit', () => removeProbeDir(dataDir))
  void app.whenReady().then(async () => {
    try {
      await main({ dataDir })
    } catch (e) {
      check('test run', false, e.stack)
    }
    for (const w of BrowserWindow.getAllWindows()) w.destroy()
    app.exit(failed ? 1 : 0)
  })
}

/** One page. host is where it is attached. */
export async function openPage({ partition, host, url }) {
  const view = new WebContentsView({
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  view.setBounds({ x: 0, y: 0, width: 1000, height: 700 })
  let win
  if (host !== 'none') {
    win = new BrowserWindow({ width: 1000, height: 700, show: false })
    win.contentView.addChildView(view)
    if (host === 'clear-window') {
      win.setOpacity(0)
      win.setIgnoreMouseEvents(true)
    }
    if (host !== 'hidden-window') win.showInactive()
  }
  const wc = view.webContents
  await wc.loadURL(url)
  wc.debugger.attach('1.3')
  // Input before the first paint is dropped. A capture makes it paint once.
  await withTimeout(wc.debugger.sendCommand('Page.captureScreenshot', { format: 'jpeg' }), 5000, 'first paint')
  return {
    view,
    win,
    cdp: (method, params, sessionId) => withTimeout(wc.debugger.sendCommand(method, params, sessionId), 5000, method),
    async close() {
      if (win && !win.isDestroyed()) win.contentView.removeChildView(view)
      if (!wc.isDestroyed()) wc.close()
      if (win && !win.isDestroyed()) win.destroy()
    },
  }
}
