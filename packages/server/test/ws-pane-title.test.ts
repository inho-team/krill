import { expect, test, vi } from 'vitest'
import { screen, startTestServer } from './helpers.js'
test('호스트가 확인한 칸 제목만 응답하며 목록에서도 탭 이름과 구별한다', async () => {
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
      send('r', '  확인  ')
      await vi.waitFor(() =>
        expect(client.ofType('terminal.paneTitle')).toMatchObject([
          { reqId: 'r', title: '확인', terminalId: 'term-1', hostId },
        ]),
      )
      const tree = await fetch(server.url + '/api/v1/hosts/' + hostId + '/tree', { headers: auth })
      expect(await tree.json()).toMatchObject([
        { worktrees: [{ terminals: [{ id: 'term-1', title: 'shell', paneTitle: '확인' }] }] },
      ])
      send('c', '')
      await vi.waitFor(() => expect(client.ofType('terminal.paneTitle')[1]).toMatchObject({ reqId: 'c', title: null }))
      send('d', '잘못된 대상', 'krill:s1')
      await vi.waitFor(() => expect(client.ofType('error')).toContainEqual(expect.objectContaining({ reqId: 'd' })))
      expect(setPaneTitle).toHaveBeenCalledTimes(2)
    } finally {
      client.ws.close()
    }
  } finally {
    await server.close()
  }
})
