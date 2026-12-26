import { beforeEach, expect, test, vi } from 'vitest'

const calls: { method: string; params: unknown }[] = []
let replies: unknown[] = []
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrca: async (_conn: unknown, method: string, params: unknown, schema: unknown) => {
    calls.push({ method, params })
    const { expectShape } = await import('../src/expect-shape.js')
    return expectShape(method, replies.shift(), schema as never)
  },
}))
const { orcaMachine } = await import('../src/machine.js')

beforeEach(() => {
  calls.length = 0
  replies = []
})

const port = (over: object) => ({
  id: 'p',
  bindHost: '*',
  connectHost: 'localhost',
  port: 5173,
  pid: 42,
  processName: 'node',
  protocol: 'unknown',
  kind: 'external',
  ...over,
})

test('converts the port owner and the address to open', async () => {
  const owner = { worktreeId: 'wt-1', repoId: 'r', displayName: 'main', path: '/x', confidence: 'cwd' }
  replies = [
    {
      platform: 'darwin',
      scannedAt: 1,
      ports: [
        port({ id: 'a', kind: 'workspace', owner, advertisedUrl: 'http://app.localhost:5173' }),
        port({ id: 'b', connectHost: '::1', port: 8443, protocol: 'https', pid: undefined }),
        port({ id: 'c', kind: 'container', port: 5432 }),
      ],
    },
  ]
  expect((await orcaMachine.ports({})).ports).toEqual([
    {
      id: 'a',
      port: 5173,
      pid: 42,
      process: 'node',
      kind: 'workspace',
      url: 'http://app.localhost:5173',
      owner: { worktreeId: 'wt-1', name: 'main' },
    },
    { id: 'b', port: 8443, process: 'node', kind: 'external', url: 'https://[::1]:8443' },
    { id: 'c', port: 5432, pid: 42, process: 'node', kind: 'container', url: 'http://localhost:5432' },
  ])
  // Unknown kinds are not passed over silently.
  replies = [{ ports: [port({ kind: 'tunnel' })] }]
  await expect(orcaMachine.ports({})).rejects.toThrow('workspacePorts.scan')
})

test('gives the reason orca did not end it as is', async () => {
  replies = [{ ok: false, reason: 'The port is no longer listening.' }, { ok: true }]
  expect(await orcaMachine.stopPort({}, { pid: 42, port: 5173 })).toEqual({
    state: 'refused',
    reason: 'The port is no longer listening.',
  })
  expect(await orcaMachine.stopPort({}, { pid: 42, port: 5173 })).toEqual({ state: 'stopped' })
  expect(calls[0]).toEqual({ method: 'workspacePorts.kill', params: { pid: 42, port: 5173 } })
})

test('sorts the ways to update into four kinds', async () => {
  const update = (agent: string, over: object) => ({
    agent,
    installedVersion: '1.0.0',
    latestVersion: '1.1.0',
    command: 'x update',
    runnable: false,
    ...over,
  })
  replies = [
    {
      updates: [
        update('claude', { runnable: true }),
        update('codex', {}),
        update('grok', { command: 'https://example.com/update' }),
        update('cursor', { message: 'Managed elsewhere' }),
      ],
    },
  ]
  expect((await orcaMachine.updates({})).updates.map((u) => u.how)).toEqual([
    { kind: 'run', text: 'x update' },
    { kind: 'command', text: 'x update' },
    { kind: 'page', text: 'https://example.com/update' },
    { kind: 'note', text: 'Managed elsewhere' },
  ])
})
