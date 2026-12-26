// The agent browser of the test server. Starts the chrome-headless-shell downloaded by Playwright with a temporary profile and attaches over CDP.
// It does not touch the user's Chrome or sign-ins. Returns undefined if nothing has been downloaded.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import type { Cdp } from '../../../packages/browser/src/index.js'
import type { BrowserHost, BrowserHostEvents } from '../../../packages/server/src/browser/browser.js'

const AGENT = { width: 1280, height: 800 }

function findShell(): string | undefined {
  const root = join(homedir(), 'Library/Caches/ms-playwright')
  if (!existsSync(root)) return undefined
  return readdirSync(root)
    .filter((d) => d.startsWith('chromium_headless_shell-'))
    .sort()
    .reverse()
    .map((d) => join(root, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell'))
    .find((p) => existsSync(p))
}

type Listener = (method: string, params: never, sessionId?: string) => void
type Page = { target: string; session: string; spaceId: string; mine: boolean }

/** popup acts as if my tab opened a new window; block acts as if a new window was blocked. */
export type FakeBrowser = BrowserHost & {
  popup(openerId: string, url: string): void
  block(id: string, url: string): void
}

export async function realBrowser(): Promise<FakeBrowser | undefined> {
  const path = findShell()
  if (!path) return undefined
  const child = spawn(
    path,
    [
      '--remote-debugging-port=0',
      `--user-data-dir=${mkdtempSync(join(tmpdir(), 'pitter-chrome-'))}`,
      '--no-first-run',
      '--touch-events=enabled',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  process.on('exit', () => child.kill())
  const url = await new Promise<string>((done, fail) => {
    let text = ''
    child.stderr.on('data', (d: Buffer) => {
      text += String(d)
      const at = /DevTools listening on (ws:\S+)/.exec(text)
      if (at) done(at[1]!)
    })
    child.once('exit', () => fail(new Error('Chrome exited right away')))
  })
  const ws = new WebSocket(url)
  await new Promise((done) => ws.once('open', done))

  let last = 0
  const waiting = new Map<number, { done(v: unknown): void; fail(e: Error): void }>()
  const listeners = new Map<string, Set<Listener>>()
  /** Frame session inside a page → that page's session. */
  const parents = new Map<string, string>()
  const pages = new Map<string, Page>()
  let events: BrowserHostEvents
  const send = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<never>((done, fail) => {
      const id = ++last
      waiting.set(id, { done: done as (v: unknown) => void, fail })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  const idOf = (session: string) => [...pages].find(([, p]) => p.session === session)?.[0]
  /** Like the desktop app, report alerts in my tabs through page info. */
  const asked = (
    id: string,
    d: { type: 'alert' | 'confirm' | 'prompt'; message: string; defaultPrompt?: string; url: string },
  ) => {
    if (!pages.get(id)?.mine) return
    const ask = { id: `d${++last}`, from: new URL(d.url).origin, text: d.message }
    events.state(id, {
      prompt: d.type === 'prompt' ? { ...ask, kind: 'prompt', value: d.defaultPrompt ?? '' } : { ...ask, kind: d.type },
    })
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw))
    if (m.id !== undefined) {
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      return m.error ? w?.fail(new Error(m.error.message)) : w?.done(m.result)
    }
    if (!m.sessionId) return
    const root = parents.get(m.sessionId) ?? m.sessionId
    if (m.method === 'Target.attachedToTarget') parents.set(m.params.sessionId, root)
    for (const fn of listeners.get(root) ?? [])
      fn(m.method, m.params as never, root === m.sessionId ? undefined : m.sessionId)
    const pageId = root === m.sessionId ? idOf(root) : undefined
    if (pageId && m.method === 'Page.frameNavigated' && !m.params.frame.parentId)
      events.state(pageId, { url: m.params.frame.url, loading: true, error: null })
    if (pageId && m.method === 'Page.loadEventFired') void tell(pageId)
    if (pageId && m.method === 'Page.javascriptDialogOpening') asked(pageId, m.params)
  })
  const evaluate = async (p: Page, expression: string) =>
    ((await send('Runtime.evaluate', { expression, returnByValue: true }, p.session)) as { result: { value: unknown } })
      .result.value
  const tell = async (id: string) => {
    const p = pages.get(id)
    if (!p) return
    const h = (await send('Page.getNavigationHistory', {}, p.session)) as {
      currentIndex: number
      entries: unknown[]
    }
    events.state(id, {
      title: String(await evaluate(p, 'document.title')),
      loading: false,
      canGoBack: h.currentIndex > 1,
      canGoForward: h.currentIndex < h.entries.length - 1,
    })
  }
  const size = (p: Page, s: { width: number; height: number }) =>
    send('Emulation.setDeviceMetricsOverride', { ...s, deviceScaleFactor: 2, mobile: false }, p.session)

  const ready = new Map<string, Promise<Page>>()
  const open: BrowserHost['open'] = ({ pageId, spaceId, owner, url: to }) => {
    const made = (async () => {
      const { targetId } = (await send('Target.createTarget', { url: 'about:blank' })) as { targetId: string }
      const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string }
      const page = { target: targetId, session: sessionId, spaceId, mine: owner === 'user' }
      pages.set(pageId, page)
      await send('Page.enable', {}, sessionId)
      await size(page, AGENT)
      if (to !== 'about:blank') await send('Page.navigate', { url: to }, sessionId)
      return page
    })()
    ready.set(pageId, made)
  }
  const at = async (id: string) => {
    const p = await ready.get(id)
    if (!p) throw new Error(`no such page: ${id}`)
    return p
  }
  const later = (id: string, act: (p: Page) => Promise<unknown>) =>
    void at(id)
      .then(act)
      .catch((e: Error) => console.log('browser error', e.message))
  const inSpace = (id: string) => [...pages.values()].filter((p) => p.spaceId === id)
  const cdpOf = async (id: string): Promise<Cdp> => {
    const { session } = await at(id)
    return {
      send: (method, params, child_) => {
        if (method.startsWith('Input.')) console.log('browser input', method, JSON.stringify(params).slice(0, 140))
        return send(method, params, child_ ?? session)
      },
      on: (fn) => {
        const all = listeners.get(session) ?? new Set()
        listeners.set(session, all)
        all.add(fn as Listener)
        return () => void all.delete(fn as Listener)
      },
    }
  }
  return {
    bind: (e) => void (events = e),
    open,
    navigate: (id, to) => later(id, (p) => send('Page.navigate', { url: to }, p.session)),
    back: (id) => later(id, (p) => evaluate(p, 'history.back()')),
    reload: (id) => later(id, (p) => send('Page.reload', {}, p.session)),
    close: (id) => {
      later(id, (p) => send('Target.closeTarget', { targetId: p.target }))
      pages.delete(id)
      ready.delete(id)
    },
    cdp: cdpOf,
    inspect: async (id) => ({ cdp: await cdpOf(id), done: () => {} }),
    lend: (id, on) => {
      console.log('my tab', on ? 'lent' : 'returned', id)
      if (!on) later(id, (p) => size(p, AGENT))
    },
    act: (id, a) => {
      console.log('my tab action', a.do)
      if (a.do === 'forward') later(id, (p) => evaluate(p, 'history.forward()'))
      if (a.do === 'stop') later(id, (p) => send('Page.stopLoading', {}, p.session))
      if (a.do === 'answer') {
        events.state(id, { prompt: null })
        later(id, (p) => send('Page.handleJavaScriptDialog', { accept: a.ok, promptText: a.text ?? '' }, p.session))
      }
    },
    display: () => {},
    popup: (openerId, to) => {
      const id = events.popup(openerId, to, false)
      if (!id) return
      open({ pageId: id, spaceId: 'me', owner: 'user', url: to })
      later(id, async () => events.opened(id))
    },
    block: (id, to) => events.blocked(id, to),
    holdMouse: () => ({ onPress: () => {}, done: () => {} }),
    focus: () => {},
    shot: async () => '',
    control: (spaceId, who) => {
      console.log('browser control', who)
      if (who !== 'remote') for (const p of inSpace(spaceId)) void size(p, AGENT)
    },
    resize: (spaceId, s) => {
      console.log('browser size', `${s.width}x${s.height}`)
      const one = pages.get(spaceId)
      for (const p of one ? [one] : inSpace(spaceId)) void size(p, s)
    },
    message: async () => true,
    copyLogin: async (from, to, site) => (
      console.log('sign-in copied', from === 'me' ? 'mine' : 'space', site, to === 'me'),
      1
    ),
    resetLogin: () => {},
    dropSpace: async () => {},
  }
}

const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Order form</title>
<style>body{font:16px sans-serif;margin:16px;max-width:600px}label{display:block;margin:14px 0}input,select,button{font-size:16px;padding:10px;min-width:200px}#list p{border-bottom:1px solid #ccc;padding:18px 0;margin:0}</style>
<h1>Order form</h1><p id="said">Not pressed yet</p>
<label>Name<br><input id="name"></label>
<label>Size<br><select id="size"><option>Small</option><option>Medium</option><option disabled>Sold out</option><option>Large</option></select></label>
<label>Delivery date<br><input id="day" type="date" value="2027-01-04"></label>
<label>File<br><input id="file" type="file"></label>
<button id="go">Order</button> <button onclick="said.textContent='You wrote: '+prompt('Write your request','Leave at the door')">Request</button> <a href="/next">Next page</a><div id="list"></div>
<script>go.onclick=()=>{if(confirm('Place the order?'))said.textContent='Order: '+document.getElementById('name').value+' / '+size.value+' / '+day.value;else said.textContent='Cancelled'}
for(let i=1;i<40;i++)list.innerHTML+='<p>Line '+i+'</p>'</script>`

/** Opens the test page for the agent to view. Returns its address. */
export function samplePages(): Promise<string> {
  const s = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(
      req.url === '/next' ? '<!doctype html><meta charset="utf-8"><title>Next page</title><h1>Next page</h1>' : PAGE,
    )
  })
  return new Promise((done) =>
    s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(s.address() as { port: number }).port}/`)),
  )
}
