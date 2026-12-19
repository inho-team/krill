// 0단계 시험 공용 코드(버리는 코드). 임시 데이터 폴더에서만 돈다.
import { app, BrowserWindow, WebContentsView } from 'electron'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function withTimeout(promise, ms, label) {
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: ${ms}ms 안에 끝나지 않음`)), ms)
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

/** 이름과 위치를 확인하고 이 시험의 임시 폴더만 지운다. */
function removeProbeDir(dir) {
  const ok = dirname(realpathSync(dir)) === realpathSync(tmpdir()) && basename(dir).startsWith('krill-browser-probe-')
  console.log(`정리 대상 ${dir}`)
  if (!ok) throw new Error(`시험 폴더가 아니어서 지우지 않음: ${dir}`)
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}

/** 시험을 감싼다. ESM 최상위에서 ready를 기다리면 멈추므로 콜백으로 받는다. */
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
      check('시험 실행', false, e.stack)
    }
    for (const w of BrowserWindow.getAllWindows()) w.destroy()
    app.exit(failed ? 1 : 0)
  })
}

/** 페이지 하나. host는 붙일 곳이다. */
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
  // 첫 화면을 그리기 전의 입력은 버려진다. 캡처로 한 번 그리게 한다.
  await withTimeout(wc.debugger.sendCommand('Page.captureScreenshot', { format: 'jpeg' }), 5000, '첫 화면')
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
