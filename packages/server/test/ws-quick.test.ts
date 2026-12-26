import { expect, test, vi } from 'vitest'
import type { SavedQuickCommand } from '@pitter/protocol'
import { screen, startTestServer } from './helpers.js'

test('quick commands go only to the screen that asked, and saving one types nothing into the terminal', async () => {
  const saved: SavedQuickCommand[] = []
  const { server, auth, logs } = await startTestServer({
    quickCommands: async (_conn, add, change) => {
      if (add) saved.push({ ...add, id: 'one' })
      if (change) {
        expect(change.id).toBe('one')
        expect(saved[0]).toEqual({ ...change.before, id: change.id })
        saved.splice(0, 1)
        if (change.after) saved.push({ ...change.after, id: change.id })
      }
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
      const add = { kind: 'shell', repoId: 'r', label: 'Run', text: 'echo test-quick-content', enter: false } as const
      client.send({ type: 'terminal.quick', reqId: 'save', hostId, add })
      await vi.waitFor(() =>
        expect(client.ofType('terminal.quickResult')).toEqual([
          { v: 1, type: 'terminal.quickResult', reqId: 'save', hostId, commands: [{ ...add, id: 'one' }] },
        ]),
      )
      client.send({ type: 'terminal.quick', reqId: 'read', hostId })
      await vi.waitFor(() =>
        expect(client.ofType('terminal.quickResult')[1]).toMatchObject({
          reqId: 'read',
          commands: [{ ...add, id: 'one' }],
        }),
      )
      const edited = { ...add, label: 'Changed' }
      client.send({ type: 'terminal.quick', reqId: 'edit', hostId, change: { id: 'one', before: add, after: edited } })
      await vi.waitFor(() =>
        expect(client.ofType('terminal.quickResult')[2]).toMatchObject({ commands: [{ ...edited, id: 'one' }] }),
      )
      client.send({
        type: 'terminal.quick',
        reqId: 'delete',
        hostId,
        change: { id: 'one', before: edited, after: null },
      })
      await vi.waitFor(() => expect(client.ofType('terminal.quickResult')[3]).toMatchObject({ commands: [] }))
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
