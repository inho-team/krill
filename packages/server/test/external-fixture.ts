import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RemoteStatus } from '@pitter/protocol'
import { onTestFinished } from 'vitest'
import WebSocket from 'ws'
import { startPitterServer } from '../src/index.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'

export const pushed: string[] = []
export async function start(
  tailscale: 'ok' | 'missing' = 'ok',
  webRoot?: string,
  more: Partial<Parameters<typeof startPitterServer>[0]> = {},
) {
  const runs: string[][] = []
  const fake = fakeOrca()
  const server = await startPitterServer({
    dataDir: mkdtempSync(join(tmpdir(), 'krill-ext-')),
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    ...(webRoot ? { webRoot } : {}),
    orca: fake.deps,
    pushFetch: (async (url: string) => {
      pushed.push(url)
      return new Response(null, { status: 201 })
    }) as unknown as typeof fetch,
    log: () => {},
    ...more,
    tailscale:
      tailscale === 'missing'
        ? null
        : async (args) => {
            runs.push(args)
            return args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''
          },
  })
  /** Turns it off during a test. Called several times, it turns off only once. */
  let stopped: Promise<void> | undefined
  const stop = () => (stopped ??= server.close())
  onTestFinished(stop)
  const local = (path: string, init: RequestInit = {}) =>
    fetch(`${server.url}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...init.headers },
    })
  const enable = async () => {
    const r = await local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })
    return (await r.json()) as RemoteStatus
  }
  return { server, stop, runs, local, enable, fake }
}

export async function pair(t: Awaited<ReturnType<typeof start>>, ext: string, headers: Record<string, string> = {}) {
  const { code } = (await (await t.local('/api/v1/remote/code', { method: 'POST' })).json()) as { code: string }
  const r = await fetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ code, name: 'iPhone' }),
  })
  return { r, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0]! }
}

export function connect(url: string, headers: Record<string, string>) {
  return new Promise<{ ws: WebSocket; status: 'open' } | { status: number }>((resolve) => {
    const ws = new WebSocket(url, { headers })
    ws.once('open', () => resolve({ ws, status: 'open' }))
    ws.once('unexpected-response', (_q, res) => resolve({ status: res.statusCode ?? 0 }))
    ws.once('error', () => resolve({ status: -1 }))
  })
}
