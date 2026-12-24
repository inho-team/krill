import { expect, test, vi } from 'vitest'
import type { QuickCommand } from '@pitter/protocol'
import { screen, startTestServer } from './helpers.js'

test('빠른 명령은 요청한 화면에만 보내고 저장해도 터미널에 입력하지 않는다', async () => {
  const saved: QuickCommand[] = []
  const { server, auth, logs } = await startTestServer({
    quickCommands: async (_conn, add) => {
      if (add) saved.push(add)
      return saved
    },
  })
  try {
    const res = await fetch(server.url + '/api/v1/hosts', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }),
    })
    const { id: hostId } = (await res.json()) as { id: string }
    const client = await screen(server.url)
    const other = await screen(server.url)
    try {
      const add = { kind: 'shell', repoId: 'r', label: '실행', text: 'echo test-quick-content', enter: false } as const
      client.send({ type: 'terminal.quick', reqId: 'save', hostId, add })
      await vi.waitFor(() =>
        expect(client.ofType('terminal.quickResult')).toEqual([
          { v: 1, type: 'terminal.quickResult', reqId: 'save', hostId, commands: [add] },
        ]),
      )
      client.send({ type: 'terminal.quick', reqId: 'read', hostId })
      await vi.waitFor(() =>
        expect(client.ofType('terminal.quickResult')[1]).toMatchObject({ reqId: 'read', commands: [add] }),
      )
      expect(other.ofType('terminal.quickResult')).toEqual([])
      expect(client.ofType('terminal.data')).toEqual([])
      expect(logs.join('')).not.toContain(add.text)
    } finally {
      client.ws.close()
      other.ws.close()
    }
  } finally {
    await server.close()
  }
})
