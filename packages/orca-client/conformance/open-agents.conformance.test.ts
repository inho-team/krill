import { beforeAll, expect, test } from 'vitest'
import { agentRoot, listOpenAgents, type OrcaConnection } from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// Only reads agent.list, which the pitter session command uses. Titles and answers are not printed.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')

let conn: OrcaConnection
beforeAll(() => {
  prepareDevHome()
  conn = loadDevHost(hostName)
})

test('agent.list is read as a list of open agents', async () => {
  const { agents } = await listOpenAgents(conn)
  expect(Array.isArray(agents)).toBe(true)
  expect(agents.filter((a) => !a.worktreeId).length).toBe(0)
})

test('agent.show returns the ID from the list as is', async () => {
  const { agents } = await listOpenAgents(conn)
  const id = agents.find((a) => a.kind === 'chat' && a.sessionId)?.sessionId
  // On a device without open chats there is nothing to check.
  if (id) expect((await agentRoot(conn, id)) === id).toBe(true)
})
