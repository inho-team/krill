import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'
import { probeServers } from '../src/browser/browser-probe.js'

const open: { close(): void }[] = []
afterEach(() => {
  for (const s of open.splice(0)) s.close()
})
async function serve(handler: RequestListener, host = '127.0.0.1'): Promise<number> {
  const s = createServer(handler)
  await new Promise<void>((r) => s.listen(0, host, r))
  open.push({ close: () => (s.closeAllConnections(), s.close()) })
  return (s.address() as AddressInfo).port
}

test('웹 페이지를 주는 포트만 제목과 함께 준다', async () => {
  const html = { 'content-type': 'text/html; charset=utf-8' }
  const page = await serve((_q, r) => r.writeHead(200, html).end('<title> 내  앱 &amp; 문서 </title>'))
  const six = await serve((_q, r) => r.writeHead(404, html).end('<p>없음'), '::1')
  const api = await serve((_q, r) => r.writeHead(200, { 'content-type': 'application/json' }).end('{}'))
  // 제목을 준 뒤 끝나지 않는 응답.
  const slow = await serve((_q, r) => void r.writeHead(200, html).write('<title>느림</title>'))
  const silent = await serve(() => {})
  const got = await probeServers([page, page, six, api, slow, silent])
  expect(got).toEqual([
    { port: page, url: `http://localhost:${page}/`, title: '내 앱 & 문서' },
    { port: six, url: `http://localhost:${six}/`, title: '' },
    { port: slow, url: `http://localhost:${slow}/`, title: '느림' },
  ])
})
