// Copies the cookies and localStorage of only one site to another storage. Values are never printed anywhere.
import { WebContentsView } from 'electron'
import { withTimeout } from './harness.mjs'

export const belongs = (domain, site) => {
  const host = domain.replace(/^\./, '')
  return host === site || host.endsWith(`.${site}`)
}

/** Runs fn on an empty page of that origin without sending requests to the real site. */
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
    await withTimeout(wc.loadURL(`${origin}/`), 5000, 'empty page')
    const r = await d.sendCommand('Runtime.evaluate', { expression, returnByValue: true })
    if (r.exceptionDetails) throw new Error('could not access localStorage')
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
      failed.push(c.name.startsWith('__') ? '__*' : 'other')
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
