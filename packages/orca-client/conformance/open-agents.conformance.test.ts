import { beforeAll, expect, test } from 'vitest'
import { listOpenAgents, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// krill session 명령이 쓰는 agent.list를 읽기만 한다. 제목과 답변은 출력하지 않는다.
const hostName = process.env.KRILL_CONFORMANCE_HOST
if (!hostName) throw new Error('KRILL_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')

let conn: OrcaConnection
beforeAll(() => {
  prepareDevHome()
  conn = loadDevHost(hostName)
})

test('agent.list가 열린 에이전트 목록으로 읽힌다', async () => {
  const { agents } = await listOpenAgents(conn)
  expect(Array.isArray(agents)).toBe(true)
  expect(agents.filter((a) => !a.worktreeId).length).toBe(0)
})
