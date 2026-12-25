// 이 폴더만 이 컴퓨터에 열어 주는 정적 서버. 사용: node server.mjs [포트]
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' }
const port = Number(process.argv[2] ?? 4630)

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const file = normalize(root + (path === '/' ? 'index.html' : path))
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error('폴더 밖')
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': `${types[extname(file)] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store' })
    res.end(body)
  } catch {
    res.writeHead(404).end('없음')
  }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`))
