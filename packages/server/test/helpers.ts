import type { ClientMessage, ServerMessage } from '@pitter/protocol'
import WebSocket from 'ws'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startPitterServer } from '../src/index.js'
import { fakeOrca } from './fake-orca.js'

export const TOKEN = 'test-session-token'

export async function startTestServer(
  over: Parameters<typeof fakeOrca>[0] = {},
  opts: Partial<Parameters<typeof startPitterServer>[0]> = {},
) {
  const fake = fakeOrca(over)
  const logs: string[] = []
  const server = await startPitterServer({
    dataDir: mkdtempSync(join(tmpdir(), 'krill-srv-')),
    sessionToken: TOKEN,
    port: 0,
    orca: fake.deps,
    log: (line) => logs.push(line),
    ...opts,
  })
  return { server, fake, logs, auth: { authorization: `Bearer ${TOKEN}` } }
}

type Msg<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>
type Bare<M = ClientMessage> = M extends { v: 1 } ? Omit<M, 'v'> : never

/** One local window screen (one WebSocket connection). */
export async function screen(url: string) {
  const ws = new WebSocket(`${url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`, { origin: url })
  const got: ServerMessage[] = []
  ws.on('message', (raw) => got.push(JSON.parse(String(raw)) as ServerMessage))
  await new Promise((ok, fail) => ws.once('open', ok).once('error', fail))
  return {
    ws,
    send: (m: Bare) => ws.send(JSON.stringify({ v: 1, ...m })),
    ofType: <T extends ServerMessage['type']>(type: T) => got.filter((m): m is Msg<T> => m.type === type),
  }
}
