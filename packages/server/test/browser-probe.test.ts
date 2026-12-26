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

test('gives only ports that serve a web page, with the title', async () => {
  const html = { 'content-type': 'text/html; charset=utf-8' }
  const page = await serve((_q, r) => r.writeHead(200, html).end('<title> My  café &amp; docs </title>'))
  const six = await serve((_q, r) => r.writeHead(404, html).end('<p>none'), '::1')
  const api = await serve((_q, r) => r.writeHead(200, { 'content-type': 'application/json' }).end('{}'))
  // A response that never ends after giving the title.
  const slow = await serve((_q, r) => void r.writeHead(200, html).write('<title>slow</title>'))
  const silent = await serve(() => {})
  const got = await probeServers([page, page, six, api, slow, silent])
  expect(got).toEqual([
    { port: page, url: `http://localhost:${page}/`, title: 'My café & docs' },
    { port: six, url: `http://localhost:${six}/`, title: '' },
    { port: slow, url: `http://localhost:${slow}/`, title: 'slow' },
  ])
})
