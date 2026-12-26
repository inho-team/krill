import { beforeAll, expect, test } from 'vitest'
import { orcaUsage, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// Only reads accounts.list, which Settings > Connected AI (B3) uses (refreshUsage:false). Account info is not printed.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')

let conn: OrcaConnection
beforeAll(() => {
  prepareDevHome()
  conn = loadDevHost(hostName)
})

test('accounts.list is read as usage per engine', async () => {
  const engines = await orcaUsage.get(conn)
  expect(engines.length).toBeGreaterThan(0)
  for (const e of engines) {
    expect(['claude', 'codex', 'antigravity', 'gemini']).toContain(e.engine)
    expect(['ok', 'unavailable', 'error']).toContain(e.status)
    for (const w of e.windows) expect(w.usedPercent).toBeGreaterThanOrEqual(0)
  }
  expect(JSON.stringify(engines)).not.toContain('@')
})
