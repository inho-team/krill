import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** 브라우저 시험용 로컬 사이트. 외부 사이트에 기대지 않는다. */
export async function startSite(): Promise<{ url: string; hits: string[]; close(): Promise<void> }> {
  const hits: string[] = []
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
    const title = u.searchParams.get('t') ?? u.pathname
    res
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(`<!doctype html><title>${title}</title><body style="background:#2563eb;color:#fff"><h1>${title}</h1></body>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections()
        server.close(() => r())
      }),
  }
}
