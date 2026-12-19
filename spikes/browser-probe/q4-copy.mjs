// 로그인 복사를 가짜 사이트로 확인한다(외부 접속 없음).
import { session, WebContentsView } from 'electron'
import { startFixtures } from './fixtures.mjs'
import { check, runProbe } from './harness.mjs'
import { copyLogin } from './copy-login.mjs'

runProbe(async () => {
  const f = await startFixtures()
  const from = session.fromPartition('from')
  const to = session.fromPartition('to')
  const expirationDate = Math.floor(Date.now() / 1000) + 86_400
  const base = { url: 'https://app.good.test/', secure: true }
  await from.cookies.set({ ...base, name: '__Host-sid', value: 's1', httpOnly: true, sameSite: 'lax', path: '/', expirationDate })
  await from.cookies.set({ ...base, name: 'wide', value: 's2', domain: '.good.test', sameSite: 'no_restriction', path: '/x' })
  await from.cookies.set({ url: 'http://good.test/', name: 'plain', value: 's3', sameSite: 'strict' })
  await from.cookies.set({ url: 'https://other.test/', name: 'other', value: 's4', secure: true })
  await from.cookies.set({ url: 'https://notgood.test/', name: 'lookalike', value: 's5', secure: true })
  const setStorage = async (origin) => {
    const view = new WebContentsView({ webPreferences: { session: from } })
    await view.webContents.loadURL(`${origin}/basic`)
    await view.webContents.executeJavaScript(`localStorage.setItem('token', 'ls')`)
    view.webContents.close()
  }
  await setStorage(f.a)
  await setStorage(f.b)
  const r = await copyLogin(from, to, 'good.test')
  const pick = async (s) =>
    JSON.stringify((await s.cookies.get({})).filter((c) => /good\.test$/.test(c.domain) && c.name !== 'lookalike').sort((x, y) => x.name.localeCompare(y.name)))
  check('쿠키 속성이 같음', (await pick(from)) === (await pick(to)))
  check('쿠키 수', r.cookies === 3 && r.failed === 0, JSON.stringify(r))
  check('다른 사이트는 0개', (await to.cookies.get({})).length === 3)
  const ls = await copyLogin(from, to, '127.0.0.1', [f.a, f.b])
  const read = async (origin) => {
    const view = new WebContentsView({ webPreferences: { session: to } })
    await view.webContents.loadURL(`${origin}/basic`)
    const v = await view.webContents.executeJavaScript(`localStorage.getItem('token')`)
    view.webContents.close()
    return v
  }
  check('localStorage 복사', ls.localStorage === 1 && (await read(f.a)) === 'ls')
  check('다른 출처 localStorage 없음', (await read(f.b)) === null)
  await f.close()
})
