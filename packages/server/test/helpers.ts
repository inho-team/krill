import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startKrillServer } from '../src/index.js'
import { fakeOrca } from './fake-orca.js'

export const TOKEN = 'test-session-token'

export async function startTestServer(over: Parameters<typeof fakeOrca>[0] = {}) {
  const fake = fakeOrca(over)
  const logs: string[] = []
  const server = await startKrillServer({
    dataDir: mkdtempSync(join(tmpdir(), 'krill-srv-')),
    sessionToken: TOKEN,
    port: 0,
    orca: fake.deps,
    log: (line) => logs.push(line),
  })
  return { server, fake, logs, auth: { authorization: `Bearer ${TOKEN}` } }
}
