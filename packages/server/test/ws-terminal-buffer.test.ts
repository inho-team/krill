import { expect, test, vi } from 'vitest'
import { screen, startTestServer } from './helpers.js'

test('changes the history and the input mode only on the connected screen, and keeps the subscription when the host refuses', async () => {
  const changeTerminalBuffer = vi.fn(async () => {})
  const { server, auth, fake } = await startTestServer({ changeTerminalBuffer })
  try {
    const res = await fetch(server.url + '/api/v1/hosts', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }),
    })
    const { id: hostId } = (await res.json()) as { id: string }
    const client = await screen(server.url)
    const ref = { hostId, terminalId: 'term-1' }
    try {
      const send = (reqId: string, action: 'clear' | 'reset') =>
        client.send({ type: 'terminal.buffer', reqId, ...ref, action })
      send('detached', 'clear')
      await vi.waitFor(() =>
        expect(client.ofType('error')).toContainEqual(expect.objectContaining({ reqId: 'detached' })),
      )
      expect(changeTerminalBuffer).not.toHaveBeenCalled()
      client.send({ type: 'terminal.attach', reqId: 'a', ...ref, cols: 109, rows: 27 })
      await vi.waitFor(() => expect(fake.streams).toHaveLength(1))
      fake.streams[0]!.sink.onSnapshot({ serialized: 'old', cols: 109, rows: 27 })
      changeTerminalBuffer.mockRejectedValueOnce(new Error('unsupported'))
      send('old', 'reset')
      await vi.waitFor(() => expect(client.ofType('error')).toContainEqual(expect.objectContaining({ reqId: 'old' })))
      expect(fake.streams[0]!.closed).toBe(false)
      send('new', 'clear')
      await vi.waitFor(() => expect(client.ofType('terminal.bufferDone')).toMatchObject([{ ...ref, reqId: 'new' }]))
      expect(changeTerminalBuffer).toHaveBeenLastCalledWith(expect.anything(), 'term-1', 'clear')
      expect(fake.streams[0]!.closed).toBe(true)
      expect(fake.streams[1]).toMatchObject({ handle: 'term-1', cols: 109, rows: 27 })
      expect(fake.sent).toEqual([])
    } finally {
      client.ws.close()
    }
  } finally {
    await server.close()
  }
})
