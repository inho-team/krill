// Sign-in steps that can be checked without an account. Enters only a nonexistent address and no password.
import { BrowserWindow, session } from 'electron'
import { check, info, runProbe, sleep, waitFor, withTimeout } from './harness.mjs'

const [kind, mode] = process.env.PART.split(':')
const where = (wc) => {
  const u = URL.parse(wc.getURL())
  return u ? `${u.hostname}${u.pathname}` : '(empty screen)'
}
const js = (wc, code) => withTimeout(wc.executeJavaScript(code, true), 5000, 'reading the page')
const heading = (wc) =>
  js(wc, `[...document.querySelectorAll('h1,h2,[role=heading],[aria-live] ')].map((e) => e.innerText.trim()).filter(Boolean).slice(0, 5).join(' | ').slice(0, 300)`)

function open() {
  const s = session.fromPartition(`reach-${mode}`)
  if (mode === 'stripped') s.setUserAgent(s.getUserAgent().replace(/\s?krill-browser-probe\/\S+/, ''))
  s.setPermissionRequestHandler((_w, _p, done) => done(false))
  const win = new BrowserWindow({ width: 1000, height: 780, show: false, webPreferences: { session: s, sandbox: true, contextIsolation: true } })
  win.setOpacity(0)
  win.setIgnoreMouseEvents(true)
  win.showInactive()
  if (mode === 'debugger') win.webContents.debugger.attach('1.3')
  return win
}

async function google() {
  const wc = open().webContents
  await withTimeout(wc.loadURL('https://accounts.google.com/'), 20_000, 'opening Google')
  const ready = await waitFor(() => js(wc, `Boolean(document.querySelector('#identifierId, input[type=email], input[name=identifier]'))`), 10_000)
  check(`Google first screen (${mode})`, ready, where(wc))
  if (!ready) return info('screen', await heading(wc))
  await js(wc, `document.querySelector('#identifierId, input[type=email], input[name=identifier]').focus()`)
  await wc.insertText(`krill-probe-no-such-account-${Date.now()}@gmail.com`)
  await sleep(300)
  const before = `${where(wc)} ${await heading(wc)}`
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' })
  wc.sendInputEvent({ type: 'char', keyCode: 'Return' })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' })
  await waitFor(async () => {
    const invalid = await js(wc, `document.querySelector('#identifierId, input[type=email], input[name=identifier]')?.getAttribute('aria-invalid') === 'true'`).catch(() => false)
    return invalid || `${where(wc)} ${await heading(wc).catch(() => '')}` !== before
  }, 12_000)
  await sleep(1500)
  const text = await js(wc, `document.body.innerText.slice(0, 1500)`)
  const rejected = /rejected/.test(where(wc)) || /안전하지 않|not be secure|로그인할 수 없|Couldn.t sign you in/i.test(text)
  check(`not refused at the next Google step (${mode})`, !rejected, where(wc))
  info(`Google response (${mode})`, text.replace(/krill-probe\S*/g, '<test address>').replace(/\s+/g, ' ').slice(0, 260))
}

async function popup() {
  const win = open()
  const wc = win.webContents
  let child
  wc.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false } }))
  wc.on('did-create-window', (w) => (child = w))
  await withTimeout(wc.loadURL('https://www.notion.so/login'), 25_000, 'opening the site')
  const find = `[...document.querySelectorAll('button,[role=button],a')].find((e) => /google/i.test(e.innerText || e.getAttribute('aria-label') || ''))`
  const found = await waitFor(() => js(wc, `Boolean(${find})`), 12_000)
  check('found the Google button', found, where(wc))
  if (!found) return
  await js(wc, `${find}.click()`)
  await waitFor(() => child || /google/.test(where(wc)), 10_000)
  if (!child) return info('navigated instead of a popup', where(wc))
  await waitFor(() => /google\.com/.test(where(child.webContents)), 12_000)
  await sleep(1500)
  const c = child.webContents
  check('popup went to Google', /accounts\.google\.com/.test(where(c)), where(c))
  info('popup screen', await heading(c))
  info('opener of the popup', await js(c, `window.opener !== null`))
  check('popup kept in the original window', !child.isDestroyed())
}

async function site(url) {
  const wc = open().webContents
  await withTimeout(wc.loadURL(url), 20_000, 'opening')
  const ok = await waitFor(() => js(wc, `Boolean(document.querySelector('input[type=password]'))`), 10_000)
  check('opened up to the password field', ok, where(wc))
}

const SITES = { github: 'https://github.com/login', naver: 'https://nid.naver.com/nidlogin.login', kakao: 'https://accounts.kakao.com/login/?continue=https%3A%2F%2Faccounts.kakao.com%2Fweblogin%2Faccount%2Finfo' }
runProbe(() => (kind === 'google' ? google() : kind === 'popup' ? popup() : site(SITES[kind])))
