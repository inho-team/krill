import { beforeAll, expect, test } from 'vitest'
import { orcaMachine, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// 상태 줄이 쓰는 읽기 전용 RPC만 확인한다. 프로세스를 끝내거나 CLI를 올리지 않는다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')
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
  // 이 시험 프로세스는 1번 포트를 열지 않았으므로 orca가 거절한다.
  expect(await orcaMachine.stopPort(conn, { pid: 2 ** 30, port: 1 })).toMatchObject({ state: 'refused' })
})
