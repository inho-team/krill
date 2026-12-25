// 가짜 orca를 쓴 실제 Pitter 서버. 실사용 orca와 Tailscale을 건드리지 않고 폰 주소의 흐름을 본다.
// 사용: tsx e2e/fake-server.ts <데이터 폴더> <웹 빌드 폴더> → 표준 출력에 {"local","port"} 한 줄
import { startPitterServer } from '../../../packages/server/src/index.js'
import { fakeOrca } from '../../../packages/server/test/fake-orca.js'
import { E2E_TOKEN } from './real-env.js'

const [dataDir, webRoot] = process.argv.slice(2) as [string, string]
const server = await startPitterServer({
  dataDir,
  webRoot,
  sessionToken: E2E_TOKEN,
  port: 0,
  externalPort: 0,
  orca: fakeOrca().deps,
  log: () => {},
  tailscale: async (args) =>
    args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'krill-e2e.example.ts.net.' } }) : '',
})
const r = await fetch(`${server.url}/api/v1/remote`, {
  method: 'PATCH',
  headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ enabled: true }),
})
const { port } = (await r.json()) as { port: number }
console.log(JSON.stringify({ local: server.url, port }))
process.on('SIGTERM', () => void server.close().then(() => process.exit(0)))
