import { SendOutcomeUnknown } from '@pitter/orca-client'
import { toApiError } from '../src/shared/http.js'
import { afterEach, expect, test } from 'vitest'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

test('401 for a request without the session token', async () => {
  const { server } = await startTestServer()
  close = server.close
  const r = await fetch(`${server.url}/api/v1/hosts`)
  expect(r.status).toBe(401)
})

test('an added device appears in the list with its connection state', async () => {
  const { server, auth } = await startTestServer()
  close = server.close
  const add = await fetch(`${server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'remote-mac', pairingCode: 'orca://pair?secret-code-123' }),
  })
  expect(add.status).toBe(200)
  const hosts = (await (await fetch(`${server.url}/api/v1/hosts`, { headers: auth })).json()) as unknown[]
  expect(hosts).toEqual([
    expect.objectContaining({
      name: 'remote-mac',
      isLocal: false,
      state: 'connected',
      appVersion: '1.4.310',
      verified: true,
    }),
  ])
})

test('does not write the pairing code to the logs', async () => {
  const { server, auth, logs } = await startTestServer({
    pairFromCode: async () => {
      throw new Error('ticket rejected')
    },
  })
  close = server.close
  const r = await fetch(`${server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'x', pairingCode: 'orca://pair?secret-code-123' }),
  })
  expect(r.status).toBe(400)
  expect(JSON.stringify(await r.json())).not.toContain('secret-code-123')
  expect(logs.length).toBeGreaterThan(0)
  expect(logs.join('\n')).not.toContain('secret-code-123')
})

test('the device tree leaves out hidden repositories and holds only live terminals', async () => {
  const { server, auth } = await startTestServer({
    listRepos: async () => [
      { id: 'repo-1', name: 'krill', path: '/p/krill', hidden: false },
      { id: 'repo-h', name: 'krill-conformance', path: '/p/krill-conformance', hidden: true },
    ],
    listTerminals: async () => [
      { handle: 'term-1', worktreeId: 'wt-1', title: 'zsh', live: true },
      { handle: 'term-2', worktreeId: 'wt-1', title: 'old', live: false },
    ],
  })
  close = server.close
  const add = (await (
    await fetch(`${server.url}/api/v1/hosts`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'm', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const tree = await (await fetch(`${server.url}/api/v1/hosts/${add.id}/tree`, { headers: auth })).json()
  expect(tree).toEqual([
    {
      id: 'repo-1',
      name: 'krill',
      worktrees: [
        {
          id: 'wt-1',
          rootPath: '/p/krill',
          branch: 'main',
          isMain: true,
          displayName: 'main',
          terminals: [{ id: 'term-1', title: 'zsh' }],
        },
      ],
    },
  ])
})

test('does not write the device name to the logs', async () => {
  const { server, auth, logs } = await startTestServer()
  close = server.close
  const r = await fetch(`${server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'secret-device-name', pairingCode: 'orca://pair?c' }),
  })
  const { id } = (await r.json()) as { id: string }
  await fetch(`${server.url}/api/v1/hosts/${id}`, { method: 'DELETE', headers: auth })
  expect(logs.some((l) => l.includes(id.slice(0, 8)))).toBe(true)
  expect(logs.join('\n')).not.toContain('secret-device-name')
})

test('only a lost confirmation of Enter gets its own code, and the raw error is not sent', () => {
  const cause = new Error('private details')
  const submit = toApiError(new SendOutcomeUnknown('terminal.send', cause, 'terminal-submit'))
  expect(submit.body.code).toBe('terminal_submit_unknown')
  expect(JSON.stringify(submit)).not.toContain('private details')
  expect(toApiError(new SendOutcomeUnknown('terminal.send', cause)).body.code).toBe('outcome_unknown')
})
