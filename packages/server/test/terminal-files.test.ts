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

test('그림은 임시 폴더로, 다른 파일은 워크트리의 끌어 놓기 폴더로 올린다', async () => {
  const { up, calls } = await rig()
  expect(await up({ name: '../a.PNG' })).toEqual({ status: 200, body: { path: '/tmp/paste/a.png' } })
  expect(calls.at(-1)).toMatchObject({ method: 'terminal.image', args: ['a.PNG', Buffer.from('abc')] })
  expect(await up({ name: 'a.txt', worktree: 'wt-1' })).toEqual({
    status: 200,
    body: { path: '/p/krill/.orca/drops/1/a.txt' },
  })
  expect(calls.at(-1)).toMatchObject({ method: 'terminal.drop', args: ['wt-1', 'a.txt', Buffer.from('abc')] })
})

test('Windows 워크트리의 경로는 역슬래시로 준다', async () => {
  const { up } = await rig('C:\\p\\krill')
  expect((await up({ name: 'a.txt', worktree: 'wt-1' })).body).toEqual({ path: 'C:\\p\\krill\\.orca\\drops\\1\\a.txt' })
})

test('워크트리를 모르면 그림이 아닌 파일은 올리지 않는다', async () => {
  const { up, calls } = await rig()
  expect((await up({ name: 'a.txt' })).status).toBe(400)
  expect((await up({ name: 'a.txt', worktree: 'gone' })).status).toBe(400)
  expect(calls.some((c) => c.method === 'terminal.drop')).toBe(false)
})

test('도는 프로그램과 이름 바꾸기는 orca에 묻고, 데몬 터미널에는 보내지 않는다', async () => {
  const { url, id, headers, calls } = await rig()
  const at = `${url}/api/v1/hosts/${id}`
  const running = async (t: string) => (await fetch(`${at}/terminal-running?id=${t}`, { headers })).json()
  expect(await running('term-1')).toEqual({ state: 'idle' })
  expect(await running('krill:1')).toEqual({ state: 'unknown' })
  const rename = async (terminalId: string, title: string) =>
    (await fetch(`${at}/terminal-title`, { method: 'POST', headers, body: JSON.stringify({ terminalId, title }) }))
      .status
  expect(await rename('term-1', '빌드')).toBe(200)
  expect(calls.at(-1)).toMatchObject({ method: 'terminal.rename', args: ['term-1', '빌드'] })
  expect(await rename('krill:1', '빌드')).toBe(400)
  expect(calls.filter((c) => c.method === 'terminal.rename')).toHaveLength(1)
})
