// 계정 없이 확인할 수 있는 로그인 단계. 없는 주소만 넣고 비밀번호는 넣지 않는다.
import { BrowserWindow, session } from 'electron'
import { check, info, runProbe, sleep, waitFor, withTimeout } from './harness.mjs'

const [kind, mode] = process.env.PART.split(':')
const where = (wc) => {
  const u = URL.parse(wc.getURL())
  return u ? `${u.hostname}${u.pathname}` : '(빈 화면)'
}
const js = (wc, code) => withTimeout(wc.executeJavaScript(code, true), 5000, '페이지 읽기')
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
  await withTimeout(wc.loadURL('https://accounts.google.com/'), 20_000, 'Google 열기')
  const ready = await waitFor(() => js(wc, `Boolean(document.querySelector('#identifierId, input[type=email], input[name=identifier]'))`), 10_000)
  check(`Google 첫 화면 (${mode})`, ready, where(wc))
  if (!ready) return info('화면', await heading(wc))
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
  check(`Google 다음 단계에서 거절 안 됨 (${mode})`, !rejected, where(wc))
  info(`Google 응답 (${mode})`, text.replace(/krill-probe\S*/g, '<시험 주소>').replace(/\s+/g, ' ').slice(0, 260))
}

async function popup() {
  const win = open()
  const wc = win.webContents
  let child
  wc.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false } }))
  wc.on('did-create-window', (w) => (child = w))
  await withTimeout(wc.loadURL('https://www.notion.so/login'), 25_000, '사이트 열기')
  const find = `[...document.querySelectorAll('button,[role=button],a')].find((e) => /google/i.test(e.innerText || e.getAttribute('aria-label') || ''))`
  const found = await waitFor(() => js(wc, `Boolean(${find})`), 12_000)
  check('Google 버튼 찾음', found, where(wc))
  if (!found) return
  await js(wc, `${find}.click()`)
  await waitFor(() => child || /google/.test(where(wc)), 10_000)
  if (!child) return info('팝업 대신 이동', where(wc))
  await waitFor(() => /google\.com/.test(where(child.webContents)), 12_000)
  await sleep(1500)
  const c = child.webContents
  check('팝업이 Google로 이동', /accounts\.google\.com/.test(where(c)), where(c))
  info('팝업 화면', await heading(c))
  info('팝업의 opener', await js(c, `window.opener !== null`))
  check('원래 창에서 팝업 유지', !child.isDestroyed())
}

async function site(url) {
  const wc = open().webContents
  await withTimeout(wc.loadURL(url), 20_000, '열기')
  const ok = await waitFor(() => js(wc, `Boolean(document.querySelector('input[type=password]'))`), 10_000)
  check('비밀번호 칸까지 열림', ok, where(wc))
}

const SITES = { github: 'https://github.com/login', naver: 'https://nid.naver.com/nidlogin.login', kakao: 'https://accounts.kakao.com/login/?continue=https%3A%2F%2Faccounts.kakao.com%2Fweblogin%2Faccount%2Finfo' }
runProbe(() => (kind === 'google' ? google() : kind === 'popup' ? popup() : site(SITES[kind])))
