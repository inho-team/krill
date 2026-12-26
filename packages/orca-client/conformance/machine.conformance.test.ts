import { beforeAll, expect, test } from 'vitest'
import { orcaMachine, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// Checks only the read-only RPCs used by the status bar. Does not end processes or update CLIs.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
let conn: OrcaConnection
beforeAll(() => {
  prepareDevHome()
  conn = loadDevHost(hostName)
})

test('ports, resources and update checks match the shapes Pitter reads', async () => {
  const { ports } = await orcaMachine.ports(conn)
  expect(ports.every((p) => URL.canParse(p.url) && (p.kind === 'workspace') === !!p.owner)).toBe(true)
  const r = await orcaMachine.resources(conn)
  expect(r.memory.total).toBeGreaterThan(r.memory.used)
  expect(r.cores).toBeGreaterThan(0)
  expect((await orcaMachine.updates(conn)).supported).toBe(true)
}, 180_000)

test('orca refuses to stop a process that does not own the port', async () => {
  // This test process did not open port 1, so orca refuses.
  expect(await orcaMachine.stopPort(conn, { pid: 2 ** 30, port: 1 })).toMatchObject({ state: 'refused' })
})
