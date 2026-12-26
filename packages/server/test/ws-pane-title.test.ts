import { expect, test, vi } from 'vitest'
import { screen, startTestServer } from './helpers.js'
test('answers only with a pane title the host confirmed, and keeps it apart from the tab name in the list too', async () => {
  let paneTitle = ''
  const setPaneTitle = vi.fn(async (_conn: unknown, handle: string, title: string) => {
    expect(handle).toBe('term-1')
    paneTitle = title.trim()
    return paneTitle || null
  })
  const { server, auth } = await startTestServer({
    setPaneTitle,
    listTerminals: async () => [
      { handle: 'term-1', worktreeId: 'wt-1', title: 'shell', live: true, ...(paneTitle ? { paneTitle } : {}) },
    ],
  })
  try {
    const add = await fetch(server.url + '/api/v1/hosts', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }),
    })
    const { id: hostId } = (await add.json()) as { id: string }
    const client = await screen(server.url)
    try {
      const send = (reqId: string, title: string, terminalId = 'term-1') =>
        client.send({ type: 'terminal.setPaneTitle', hostId, terminalId, title, reqId })
      send('r', '  check  ')
      await vi.waitFor(() =>
        expect(client.ofType('terminal.paneTitle')).toMatchObject([
          { reqId: 'r', title: 'check', terminalId: 'term-1', hostId },
        ]),
      )
      const tree = await fetch(server.url + '/api/v1/hosts/' + hostId + '/tree', { headers: auth })
      expect(await tree.json()).toMatchObject([
        { worktrees: [{ terminals: [{ id: 'term-1', title: 'shell', paneTitle: 'check' }] }] },
      ])
      send('c', '')
      await vi.waitFor(() => expect(client.ofType('terminal.paneTitle')[1]).toMatchObject({ reqId: 'c', title: null }))
      send('d', 'wrong target', 'krill:s1')
      await vi.waitFor(() => expect(client.ofType('error')).toContainEqual(expect.objectContaining({ reqId: 'd' })))
      expect(setPaneTitle).toHaveBeenCalledTimes(2)
    } finally {
      client.ws.close()
    }
  } finally {
    await server.close()
  }
})
