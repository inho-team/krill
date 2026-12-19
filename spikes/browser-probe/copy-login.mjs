// 한 사이트의 쿠키와 localStorage만 다른 저장소로 복사한다. 값은 어디에도 출력하지 않는다.
import { WebContentsView } from 'electron'
import { withTimeout } from './harness.mjs'

export const belongs = (domain, site) => {
  const host = domain.replace(/^\./, '')
  return host === site || host.endsWith(`.${site}`)
}

/** 실제 사이트에 요청하지 않고 그 출처의 빈 페이지에서 fn을 돌린다. */
async function atOrigin(session, origin, expression) {
  const view = new WebContentsView({ webPreferences: { session, sandbox: true, contextIsolation: true } })
  const wc = view.webContents
  const d = wc.debugger
  d.attach('1.3')
  try {
    d.on('message', (_e, method, p) => {
      if (method !== 'Fetch.requestPaused') return
      void d.sendCommand('Fetch.fulfillRequest', {
        requestId: p.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'content-type', value: 'text/html' }],
        body: '',
      })
    })
    await d.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    await withTimeout(wc.loadURL(`${origin}/`), 5000, '빈 페이지')
    const r = await d.sendCommand('Runtime.evaluate', { expression, returnByValue: true })
    if (r.exceptionDetails) throw new Error('localStorage 접근 실패')
    return r.result.value
  } finally {
    wc.close()
  }
}

export async function copyLogin(from, to, site, origins = []) {
  let cookies = 0
  const failed = []
  for (const c of await from.cookies.get({})) {
    if (!belongs(c.domain, site)) continue
    try {
      await to.cookies.set({
        url: `${c.secure ? 'https' : 'http'}://${c.domain.replace(/^\./, '')}${c.path}`,
        name: c.name,
        value: c.value,
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        ...(c.hostOnly ? {} : { domain: c.domain }),
        ...(c.session ? {} : { expirationDate: c.expirationDate }),
      })
      cookies += 1
    } catch {
      failed.push(c.name.startsWith('__') ? '__*' : '기타')
    }
  }
  let localStorage = 0
  for (const origin of origins.filter((o) => belongs(new URL(o).hostname, site))) {
    const entries = await atOrigin(from, origin, 'Object.entries(localStorage)')
    if (entries.length === 0) continue
    await atOrigin(to, origin, `for (const [k, v] of ${JSON.stringify(entries)}) localStorage.setItem(k, v)`)
    localStorage += entries.length
  }
  return { cookies, failed: failed.length, localStorage }
}
