// 사용자가 직접 로그인하는 시험 창. 로그인 화면을 읽거나 캡처하지 않고 디버거도 붙이지 않는다.
import { app, BrowserWindow, dialog, session } from 'electron'
import { appendFileSync } from 'node:fs'
import { runProbe } from './harness.mjs'
import { copyLogin } from './copy-login.mjs'

const RESULT = process.env.RESULT
const ITEMS = ['Google 로그인', 'Google로 로그인(다른 사이트)', 'GitHub', '네이버', '카카오', '복사한 공간에서 로그인 유지', '10분 뒤에도 유지', '원래 창 로그인 유지']
const SITES = {
  Google: 'https://accounts.google.com/',
  GitHub: 'https://github.com/login',
  네이버: 'https://nid.naver.com/nidlogin.login',
  카카오: 'https://accounts.kakao.com/login/?continue=https%3A%2F%2Faccounts.kakao.com%2Fweblogin%2Faccount%2Finfo',
}
const log = (o) => appendFileSync(RESULT, `${JSON.stringify(o)}\n`)
const COPY_SITE = { Google: 'google.com', GitHub: 'github.com', 네이버: 'naver.com', 카카오: 'kakao.com' }

const page = (mode, copies, note) => `<!doctype html><meta charset="utf-8"><title>krill 로그인 시험</title>
<style>body{font:14px system-ui;margin:20px;line-height:1.6}a,button{display:inline-block;margin:3px;padding:5px 10px;border:1px solid #999;border-radius:6px;background:#f6f6f6;color:#111;text-decoration:none;font:inherit}h3{margin:16px 0 4px}input{width:250px;font:inherit;padding:4px}.n{color:#0a6}</style>
<b>krill 로그인 시험</b><br>임시 저장소를 씁니다. 끝내면 로그인 정보를 지웁니다.
<div class="n">${note}</div>
<h3>1. 로그인할 사이트 열기</h3>${Object.keys(SITES).map((s) => `<a href="http://probe/open?site=${encodeURIComponent(s)}">${s}</a>`).join('')}
<form action="http://probe/open"><input name="url" placeholder="Google로 로그인할 사이트 주소"> <button>열기</button></form>
<h3>2. 로그인한 뒤 복사한 공간에서 열기</h3>${Object.keys(SITES).map((s) => `<a href="http://probe/copy?site=${encodeURIComponent(s)}">${s}</a>`).join('')}
<h3>3. 결과 적기</h3>${ITEMS.map((t, i) => `${t} <a href="http://probe/result?i=${i}&ok=1">됨</a><a href="http://probe/result?i=${i}&ok=0">안 됨</a><br>`).join('')}
<h3>Google이 거절하면</h3>지금 방식: ${mode === 'default' ? '기본값' : '앱 이름 뺌'} <a href="http://probe/mode">다른 방식으로 바꾸기</a>
<h3>끝내기</h3><a href="http://probe/done">시험 끝내고 로그인 정보 지우기</a>`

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
          // 제목에는 호스트만 보여 준다.
          const label = () => {
            const u = URL.parse(wc.getURL())
            if (!u) return
            win.setTitle(`${name} - ${u.hostname}`)
            if (s === source() && u.protocol === 'https:') origins.add(u.origin)
          }
          wc.on('did-navigate', label)
          wc.setWindowOpenHandler(({ url: to }) => (/^(https:|about:blank)/.test(to) ? { action: 'allow', overrideBrowserWindowOptions: { width: 600, height: 720 } } : { action: 'deny' }))
          wc.on('did-create-window', (child) => tune(child, `${name} 팝업`))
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
          if (!URL.canParse(to)) return show('주소를 다시 확인해 주세요.')
          open(prepare(source()), to, '로그인')
        } else if (url.pathname === '/copy') {
          const to = prepare(session.fromPartition(`copy-${(copies += 1)}`))
          const r = await copyLogin(source(), to, COPY_SITE[site], [...origins])
          log({ copy: site, mode, ...r })
          const start = { Google: 'https://myaccount.google.com/', GitHub: 'https://github.com/', 네이버: 'https://www.naver.com/', 카카오: 'https://accounts.kakao.com/weblogin/account/info' }
          open(to, start[site], '복사한 공간')
        } else if (url.pathname === '/result') {
          const item = ITEMS[Number(q.get('i'))]
          log({ item, ok: q.get('ok') === '1', mode })
          return show(`기록했습니다: ${item} - ${q.get('ok') === '1' ? '됨' : '안 됨'}`)
        } else if (url.pathname === '/mode') {
          mode = mode === 'default' ? 'stripped' : 'default'
          origins.clear()
          return show('방식을 바꿨습니다. 새 저장소라 다시 로그인해야 합니다.')
        } else if (url.pathname === '/done') {
          log({ done: true })
          resolve()
        }
      }
      panel.webContents.on('will-navigate', (e, raw) => {
        e.preventDefault()
        const url = new URL(raw)
        if (url.hostname === 'probe') act(url).catch((err) => show(`오류: ${err.message}`))
      })
      panel.on('close', (e) => {
        if (dialog.showMessageBoxSync(panel, { message: '시험을 끝내고 로그인 정보를 지울까요?', buttons: ['끝내기', '계속'], cancelId: 1 }) === 1) e.preventDefault()
      })
      panel.on('closed', resolve)
      app.on('before-quit', resolve)
      log({ started: true, userAgentHasAppName: /krill-browser-probe\//.test(source().getUserAgent()), electron: process.versions.electron })
      // SMOKE=1이면 외부 사이트 없이 버튼만 눌러 보고 끝난다.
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
