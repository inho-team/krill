import { beforeAll, expect, test } from 'vitest'
import { orcaUsage, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// 설정 Connected AI(B3)가 쓰는 accounts.list를 읽기만 한다(refreshUsage:false). 계정 정보는 출력하지 않는다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')

let conn: OrcaConnection
beforeAll(() => {
  prepareDevHome()
  conn = loadDevHost(hostName)
})

test('accounts.list가 엔진별 사용량으로 읽힌다', async () => {
  const engines = await orcaUsage.get(conn)
  expect(engines.length).toBeGreaterThan(0)
  for (const e of engines) {
    expect(['claude', 'codex', 'antigravity', 'gemini']).toContain(e.engine)
    expect(['ok', 'unavailable', 'error']).toContain(e.status)
    for (const w of e.windows) expect(w.usedPercent).toBeGreaterThanOrEqual(0)
  }
  expect(JSON.stringify(engines)).not.toContain('@')
})
