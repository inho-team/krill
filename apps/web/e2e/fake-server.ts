// A real Pitter server with a fake orca. Tests the phone address flow without touching the orca or Tailscale in daily use.
// Usage: tsx e2e/fake-server.ts <data folder> <web build folder> → one line of {"local","port"} on stdout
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
