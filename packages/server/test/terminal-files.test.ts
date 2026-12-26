import { afterEach, expect, test } from 'vitest'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig(root = '/p/krill') {
  const t = await startTestServer({
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [{ id: 'wt-1', repoId: 'repo-1', branch: 'main', path: root, isMain: true }],
    }),
  })
  close = t.server.close
  const headers = { ...t.auth, 'content-type': 'application/json' }
  const body = JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' })
  const { id } = (await (await fetch(`${t.server.url}/api/v1/hosts`, { method: 'POST', headers, body })).json()) as {
    id: string
  }
  return {
    url: t.server.url,
    id,
    headers,
    calls: t.fake.agentCalls,
    up: async (query: Record<string, string>) => {
      const r = await fetch(`${t.server.url}/api/v1/hosts/${id}/terminal-files?${new URLSearchParams(query)}`, {
        method: 'POST',
        headers: { ...t.auth, 'content-type': 'application/octet-stream' },
        body: 'abc',
      })
      return { status: r.status, body: (await r.json()) as unknown }
    },
  }
}

test('pictures go to the temporary folder, and other files to the drop folder of the worktree', async () => {
  const { up, calls } = await rig()
  expect(await up({ name: '../a.PNG' })).toEqual({ status: 200, body: { path: '/tmp/paste/a.png' } })
  expect(calls.at(-1)).toMatchObject({ method: 'terminal.image', args: ['a.PNG', Buffer.from('abc')] })
  expect(await up({ name: 'a.txt', worktree: 'wt-1' })).toEqual({
    status: 200,
    body: { path: '/p/krill/.orca/drops/1/a.txt' },
  })
  expect(calls.at(-1)).toMatchObject({ method: 'terminal.drop', args: ['wt-1', 'a.txt', Buffer.from('abc')] })
})

test('paths of a Windows worktree are given with backslashes', async () => {
  const { up } = await rig('C:\\p\\krill')
  expect((await up({ name: 'a.txt', worktree: 'wt-1' })).body).toEqual({ path: 'C:\\p\\krill\\.orca\\drops\\1\\a.txt' })
})

test('when the worktree is unknown, files that are not pictures are not uploaded', async () => {
  const { up, calls } = await rig()
  expect((await up({ name: 'a.txt' })).status).toBe(400)
  expect((await up({ name: 'a.txt', worktree: 'gone' })).status).toBe(400)
  expect(calls.some((c) => c.method === 'terminal.drop')).toBe(false)
})

test('the running program and renaming are asked of orca, and not sent for a daemon terminal', async () => {
  const { url, id, headers, calls } = await rig()
  const at = `${url}/api/v1/hosts/${id}`
  const running = async (t: string) => (await fetch(`${at}/terminal-running?id=${t}`, { headers })).json()
  expect(await running('term-1')).toEqual({ state: 'idle' })
  expect(await running('krill:1')).toEqual({ state: 'unknown' })
  const rename = async (terminalId: string, title: string) =>
    (await fetch(`${at}/terminal-title`, { method: 'POST', headers, body: JSON.stringify({ terminalId, title }) }))
      .status
  expect(await rename('term-1', 'build')).toBe(200)
  expect(calls.at(-1)).toMatchObject({ method: 'terminal.rename', args: ['term-1', 'build'] })
  expect(await rename('krill:1', 'build')).toBe(400)
  expect(calls.filter((c) => c.method === 'terminal.rename')).toHaveLength(1)
})
