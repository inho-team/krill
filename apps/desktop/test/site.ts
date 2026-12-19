import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** 브라우저 시험용 로컬 사이트. 외부 사이트에 기대지 않는다. */
export async function startSite(): Promise<{ url: string; hits: string[]; open(): number; close(): Promise<void> }> {
  const hits: string[] = []
  let open = 0
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    hits.push(u.pathname + u.search)
    if (u.pathname === '/redirect') {
      res.writeHead(302, { location: u.searchParams.get('to') ?? '/' }).end()
      return
    }
    if (u.pathname === '/file') {
      res
        .writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="note.txt"' })
        .end('내용')
      return
    }
    if (u.pathname === '/slow') {
      setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>slow</title>'), 1500)
      return
    }
    if (u.pathname === '/slow-file') {
      // 끝나지 않는 다운로드. 받는 쪽이 끊을 때까지 조금씩 보낸다.
      open++
      res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="a.zip"' })
      const tick = setInterval(() => res.write('x'.repeat(1024)), 50)
      res.on('close', () => {
        clearInterval(tick)
        open--
      })
      return
    }
    const title = u.searchParams.get('t') ?? u.pathname
    res
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(`<!doctype html><title>${title}</title><body style="background:#2563eb;color:#fff"><h1>${title}</h1></body>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits,
    open: () => open,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections()
        server.close(() => r())
      }),
  }
}
