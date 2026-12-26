// Test window where the user signs in personally. It does not read or capture the login screen and attaches no debugger.
import { app, BrowserWindow, dialog, session } from 'electron'
import { appendFileSync } from 'node:fs'
import { runProbe } from './harness.mjs'
import { copyLogin } from './copy-login.mjs'

const RESULT = process.env.RESULT
const ITEMS = ['Google sign-in', 'Sign in with Google (another site)', 'GitHub', 'Naver', 'Kakao', 'Still signed in in the copied space', 'Still signed in after 10 minutes', 'Original window still signed in']
const SITES = {
  Google: 'https://accounts.google.com/',
  GitHub: 'https://github.com/login',
  Naver: 'https://nid.naver.com/nidlogin.login',
  Kakao: 'https://accounts.kakao.com/login/?continue=https%3A%2F%2Faccounts.kakao.com%2Fweblogin%2Faccount%2Finfo',
}
const log = (o) => appendFileSync(RESULT, `${JSON.stringify(o)}\n`)
const COPY_SITE = { Google: 'google.com', GitHub: 'github.com', Naver: 'naver.com', Kakao: 'kakao.com' }

const page = (mode, copies, note) => `<!doctype html><meta charset="utf-8"><title>krill sign-in test</title>
<style>body{font:14px system-ui;margin:20px;line-height:1.6}a,button{display:inline-block;margin:3px;padding:5px 10px;border:1px solid #999;border-radius:6px;background:#f6f6f6;color:#111;text-decoration:none;font:inherit}h3{margin:16px 0 4px}input{width:250px;font:inherit;padding:4px}.n{color:#0a6}</style>
<b>krill sign-in test</b><br>Uses temporary storage. Sign-in data is deleted when you finish.
<div class="n">${note}</div>
<h3>1. Open a site to sign in to</h3>${Object.keys(SITES).map((s) => `<a href="http://probe/open?site=${encodeURIComponent(s)}">${s}</a>`).join('')}
<form action="http://probe/open"><input name="url" placeholder="Address of a site to sign in to with Google"> <button>Open</button></form>
<h3>2. After signing in, open in a copied space</h3>${Object.keys(SITES).map((s) => `<a href="http://probe/copy?site=${encodeURIComponent(s)}">${s}</a>`).join('')}
<h3>3. Record the results</h3>${ITEMS.map((t, i) => `${t} <a href="http://probe/result?i=${i}&ok=1">Works</a><a href="http://probe/result?i=${i}&ok=0">Does not work</a><br>`).join('')}
<h3>If Google refuses</h3>Current mode: ${mode === 'default' ? 'default' : 'app name removed'} <a href="http://probe/mode">Switch to the other mode</a>
<h3>Finish</h3><a href="http://probe/done">End the test and delete sign-in data</a>`

runProbe(
  () =>
    new Promise((resolve) => {
      let mode = 'default'
      let copies = 0
      const origins = new Set()
      const source = () => session.fromPartition(`login-${mode}`)
      const prepare = (s) => {
        if (mode === 'stripped') s.setUserAgent(s.getUserAgent().replace(/\s?krill-browser-probe\/\S+/, ''))
        s.setPermissionRequestHandler((_wc, _p, done) => done(false))
        return s
      }
      const open = (s, url, title) => {
        const w = new BrowserWindow({ width: 1000, height: 780, title, webPreferences: { session: s, sandbox: true, contextIsolation: true } })
        const tune = (win, name) => {
          const wc = win.webContents
          win.on('page-title-updated', (e) => e.preventDefault())
          // Show only the host in the title.
          const label = () => {
            const u = URL.parse(wc.getURL())
            if (!u) return
            win.setTitle(`${name} - ${u.hostname}`)
            if (s === source() && u.protocol === 'https:') origins.add(u.origin)
          }
          wc.on('did-navigate', label)
          wc.setWindowOpenHandler(({ url: to }) => (/^(https:|about:blank)/.test(to) ? { action: 'allow', overrideBrowserWindowOptions: { width: 600, height: 720 } } : { action: 'deny' }))
          wc.on('did-create-window', (child) => tune(child, `${name} popup`))
        }
        tune(w, title)
        w.loadURL(url).catch(() => {})
      }
      const panel = new BrowserWindow({ width: 520, height: 800, x: 20, y: 60, webPreferences: { sandbox: true, partition: 'panel' } })
      const show = (note = '') => panel.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(mode, copies, note))}`)
      const act = async (url) => {
        const q = url.searchParams
        const site = q.get('site')
        if (url.pathname === '/open') {
          const raw = q.get('url')
          const to = site ? SITES[site] : /^https:\/\//.test(raw) ? raw : `https://${raw}`
          if (!URL.canParse(to)) return show('Check the address again.')
          open(prepare(source()), to, 'sign-in')
        } else if (url.pathname === '/copy') {
          const to = prepare(session.fromPartition(`copy-${(copies += 1)}`))
          const r = await copyLogin(source(), to, COPY_SITE[site], [...origins])
          log({ copy: site, mode, ...r })
          const start = { Google: 'https://myaccount.google.com/', GitHub: 'https://github.com/', Naver: 'https://www.naver.com/', Kakao: 'https://accounts.kakao.com/weblogin/account/info' }
          open(to, start[site], 'copied space')
        } else if (url.pathname === '/result') {
          const item = ITEMS[Number(q.get('i'))]
          log({ item, ok: q.get('ok') === '1', mode })
          return show(`Recorded: ${item} - ${q.get('ok') === '1' ? 'works' : 'does not work'}`)
        } else if (url.pathname === '/mode') {
          mode = mode === 'default' ? 'stripped' : 'default'
          origins.clear()
          return show('Mode changed. The storage is new, so you need to sign in again.')
        } else if (url.pathname === '/done') {
          log({ done: true })
          resolve()
        }
      }
      panel.webContents.on('will-navigate', (e, raw) => {
        e.preventDefault()
        const url = new URL(raw)
        if (url.hostname === 'probe') act(url).catch((err) => show(`Error: ${err.message}`))
      })
      panel.on('close', (e) => {
        if (dialog.showMessageBoxSync(panel, { message: 'End the test and delete sign-in data?', buttons: ['Finish', 'Continue'], cancelId: 1 }) === 1) e.preventDefault()
      })
      panel.on('closed', resolve)
      app.on('before-quit', resolve)
      log({ started: true, userAgentHasAppName: /krill-browser-probe\//.test(source().getUserAgent()), electron: process.versions.electron })
      // With SMOKE=1, only presses the buttons without external sites and ends.
      void show().then(async () => {
        if (process.env.SMOKE !== '1') return
        const press = async (q) => {
          await panel.webContents.executeJavaScript(`document.querySelector('a[href*="${q}"]').click()`, true)
          await new Promise((r) => setTimeout(r, 500))
        }
        await press('result?i=0&ok=1')
        await press('mode')
        await press('copy?site=GitHub')
        log({ windows: BrowserWindow.getAllWindows().length })
        await press('done')
      })
      app.focus({ steal: true })
    }),
  { accessory: false },
)
