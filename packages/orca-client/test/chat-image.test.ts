import { beforeEach, expect, test, vi } from 'vitest'

let reply: object
let calls: { method: string; params: unknown }[] = []
vi.mock('../src/rpc.js', async (real) => ({
  ...(await real<typeof import('../src/rpc.js')>()),
  callOrca: async (_c: unknown, method: string, params: unknown, shape: { parse(v: unknown): unknown }) => {
    calls.push({ method, params })
    if (reply instanceof Error) throw reply
    return shape.parse(reply)
  },
}))
const { mapAgentItem } = await import('../src/agent-items.js')
const { imagePath, readChatImage } = await import('../src/chat-image.js')
const { OrcaRpcError } = await import('../src/errors.js')

beforeEach(() => void (calls = []))

test('only the server knows the image paths, and the item keeps only the count', () => {
  const item = mapAgentItem({
    itemId: 'u1',
    revision: 0,
    body: {
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'text', text: 'please look\n\n@/x/agent-session-attachments/s/note.pdf' },
        { type: 'image-ref', path: '/x/agent-session-attachments/s/a.png' },
      ],
    },
  })
  expect(item).toMatchObject({ files: ['a.png', 'note.pdf'], images: 1 })
  expect(JSON.stringify(item)).not.toContain('/x/')
  expect(imagePath(item, 0)).toBe('/x/agent-session-attachments/s/a.png')
  // Attached files and missing indexes are not images.
  expect(imagePath(item, 1)).toBeUndefined()
  expect(imagePath(undefined, 0)).toBeUndefined()
})

test('accepts only images, and says it cannot be shown if orca refuses. Connection errors are thrown', async () => {
  reply = { content: 'QUJD', isBinary: true, isImage: true, mimeType: 'image/png' }
  expect(await readChatImage({}, 'wt', '/x/a.png')).toEqual({ ok: true, mimeType: 'image/png', data: 'QUJD' })
  expect(calls).toEqual([{ method: 'files.readChatImage', params: { worktree: 'id:wt', path: '/x/a.png' } }])
  reply = { content: 'QUJD', isBinary: true, isImage: true, mimeType: 'image/svg+xml' }
  expect(await readChatImage({}, 'wt', '/x/a.svg')).toEqual({ ok: false })
  reply = new OrcaRpcError('files.readChatImage', 'runtime_error', 'file_too_large')
  expect(await readChatImage({}, 'wt', '/x/a.png')).toEqual({ ok: false })
  reply = new Error('disconnected')
  await expect(readChatImage({}, 'wt', '/x/a.png')).rejects.toThrow('disconnected')
})
