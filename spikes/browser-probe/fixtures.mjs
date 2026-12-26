// Local test pages. a and b are different sites, so iframes split into different processes.
import { createServer } from 'node:http'

const hit = (id) => `fetch('/hit?id=${id}')`
const button = (id, name = id) => `<button id="${id}" onclick="${hit(id)}">${name}</button>`
const html = (body, title = 'Test') => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${body}</body>`

export async function startFixtures() {
  const counts = new Map()
  const pages = new Map()
  pages.set('/basic', () => html(`<input id="name" aria-label="Name">${button('save', 'Save')}`))
  pages.set('/motion', () =>
    html(`<div id="n" style="font-size:80px">0</div><script>
      let i = 0; const tick = () => { n.textContent = ++i; requestAnimationFrame(tick) }; tick()</script>`),
  )
  let loads = 0
  pages.set('/frames', () =>
    html(`${button('top')}${button('dup-1', 'dup')}${button('dup-2', 'dup')}
      <input type="password" aria-label="Password" value="secret-probe">
      <iframe src="/child?id=same-frame" title="same origin"></iframe>
      <iframe src="${origins.b}/child?id=cross-frame" title="other origin"></iframe>
      <iframe src="${origins.b.replace('localhost', 'other.localhost')}/child?id=cross-frame-2" title="other origin 2"></iframe>
      <div id="host"></div><div style="height:3000px"></div>${button('below-fold')}
      <script>const b = document.createElement('button'); b.textContent = 'shadow'
      b.onclick = () => ${hit('shadow')}; host.attachShadow({ mode: 'open' }).append(b)</script>`),
  )
  pages.set('/child', (req) => html(button(new URL(req.url, 'http://x').searchParams.get('id'))))
  pages.set('/reload', () => html(button((loads += 1) === 1 ? 'before-reload' : 'after-reload', 'same name')))
  pages.set('/big', () => html(Array.from({ length: 1000 }, (_, i) => `<button>Item ${i}</button>`).join('')))
  const handler = (req, res) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/hit') {
      const id = url.searchParams.get('id')
      counts.set(id, (counts.get(id) ?? 0) + 1)
      return res.writeHead(204).end()
    }
    const page = pages.get(url.pathname)
    if (!page) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page(req))
  }
  const listen = (host) =>
    new Promise((resolve, reject) => {
      const s = createServer(handler).once('error', reject)
      s.listen(0, host, () => resolve(s))
    })
  const sa = await listen('127.0.0.1')
  const sb = await listen('localhost')
  const origins = { a: `http://127.0.0.1:${sa.address().port}`, b: `http://localhost:${sb.address().port}` }
  return {
    ...origins,
    pages,
    hits: (id) => counts.get(id) ?? 0,
    reset: () => counts.clear(),
    async close() {
      for (const s of [sa, sb]) {
        s.closeAllConnections()
        await new Promise((r) => s.close(r))
      }
    },
  }
}
export { button, html }
