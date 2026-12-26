import { createReadStream, realpathSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}
/** 예시 화면은 바깥에서 아무것도 읽지 않는다. 실수로 실제 주소를 불러도 막힌다. */
const CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' data: blob:",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

export type DemoSite = { url: string; close(): void }

/** 폴더 안에 있는 파일만 찾는다. 폴더 밖을 가리키는 링크도 거른다. */
function fileIn(root: string, url: string): string | undefined {
  try {
    const path = decodeURIComponent(url.split(/[?#]/, 1)[0]!)
    const file = realpathSync(resolve(join(root, path === '/' ? 'index.html' : path)))
    return file.startsWith(root + sep) && statSync(file).isFile() ? file : undefined
  } catch {
    // 없는 파일이거나 읽을 수 없는 주소다.
    return undefined
  }
}

/** 웹 파일만 이 컴퓨터의 임시 포트로 내준다. API가 없으므로 이 화면에서는 실제 기기에 닿지 못한다. */
export async function openDemoSite(webRoot: string): Promise<DemoSite> {
  const root = realpathSync(webRoot)
  let host = ''
  const allowed = (req: IncomingMessage) => req.method === 'GET' && req.headers.host === host
  const server = createServer((req, res) => {
    const file = allowed(req) ? fileIn(root, req.url ?? '') : undefined
    if (!file) return void res.writeHead(404).end()
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-security-policy': CSP,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    })
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res)
  })
  await new Promise<void>((ok, bad) => server.once('error', bad).listen(0, '127.0.0.1', ok))
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url: `http://${host}`,
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}
