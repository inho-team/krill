import { expect, test, vi } from 'vitest'
import { withImages } from '@pitter/orca-client'
import { terminalImage, terminalImages } from '../src/terminals/terminal-images.js'
import { terminalWatches } from '../src/terminals/terminal-live.js'
const resolve = vi.hoisted(() => vi.fn())
vi.mock('@pitter/orca-client', async (original) => ({
  ...(await original<typeof import('@pitter/orca-client')>()),
  resolveTerminalChat: resolve,
}))
const ref = { hostId: 'mac', terminalId: 't1' }
const target = { sessionId: 's', incarnation: 'i', agent: 'claude', status: 'idle' } as const
const source = 'a'.repeat(64)
const page = (path: string) => ({
  ...target,
  source,
  items: [withImages({ id: 'row', revision: 0, kind: 'user', files: ['same.png'] }, [path])],
})
function setup() {
  const conn = {}
  const hosts = { connection: vi.fn(() => conn) }
  const images = terminalImages(hosts, () => true)
  const register = (path: string) => images.register(ref, conn, page(path)).items![0]!.imageKey!
  const read = (key: string, host = 'mac') => terminalImage(hosts, host, key, 0, new AbortController().signal)
  const readImage = vi.fn().mockResolvedValue({ ok: true, mimeType: 'image/png', data: 'AAAA' })
  resolve.mockReset().mockResolvedValue({ target, readImage })
  return { hosts, conn, images, register, read, readImage }
}
test('checks the device and the run, and drops the picture when the connection changes or the screen closes while reading', async () => {
  const { hosts, conn, images, register, read, readImage } = setup()
  const key = register('/first/same.png')
  expect(await read(key, 'other')).toEqual({ ok: false })
  expect(resolve).not.toHaveBeenCalled()
  resolve.mockResolvedValueOnce({ target: { ...target, incarnation: 'other' }, readImage })
  expect(await read(key)).toEqual({ ok: false })
  hosts.connection.mockReturnValueOnce({})
  expect(await read(key)).toEqual({ ok: false })
  expect(readImage).not.toHaveBeenCalled()
  expect(await read(key)).toMatchObject({ ok: true })
  expect(readImage).toHaveBeenCalledWith(source, '/first/same.png', expect.any(AbortSignal))
  const other = terminalImages(hosts, () => true).register(ref, conn, page('/second/same.png')).items![0]!.imageKey!
  readImage.mockImplementationOnce(async () => {
    images.clear(ref)
    return { ok: true }
  })
  expect(await read(key)).toEqual({ ok: false })
  expect(await read(other)).toMatchObject({ ok: true })
})
test('when the path of the same file name changes, a live update does not leave it out and the previous key is discarded', async () => {
  const { hosts, images, read, register } = setup()
  const watch = vi.fn((_source: string, _sink: { page(p: ReturnType<typeof page>, replace: boolean): void }) => ({
    close: vi.fn(),
  }))
  resolve.mockResolvedValueOnce({ target, watch })
  const send = vi.fn()
  const watches = terminalWatches(
    hosts.connection,
    () => ['terminal.agent-id.v1', 'terminal.send-approval-guard.v1'],
    send,
    () => true,
    images,
  )
  await watches.start({ ...ref, v: 1, type: 'terminal.watchChat', binding: target, watchId: '1', source })
  const [, sink] = watch.mock.calls[0]!
  const first = register('/first/same.png')
  sink.page(page('/first/same.png'), false)
  expect(send.mock.calls[0]![0].conversation.items[0].imageKey).toBe(first)
  sink.page(page('/second/same.png'), false)
  const next = send.mock.calls[1]![0].conversation.items[0].imageKey
  expect(next).not.toBe(first)
  expect(JSON.stringify(send.mock.calls)).not.toContain('/second/')
  expect(await read(first)).toEqual({ ok: false })
  expect(await read(next)).toMatchObject({ ok: true })
  sink.page(page('/second/same.png'), true)
  expect(await read(next)).toEqual({ ok: false })
  watches.close()
})

test('a key received over the WebSocket is used only for HTTP on the same server, and is discarded after the terminal is detached', async () => {
  const { startTestServer, screen } = await import('./helpers.js')
  const { server, auth, fake } = await startTestServer()
  try {
    const response = await fetch(server.url + '/api/v1/hosts', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }),
    })
    const { id: hostId } = (await response.json()) as { id: string }
    const conn = fake.conns[0]!
    expect(conn.state.kind).toBe('connected')
    if (conn.state.kind !== 'connected') throw new Error('connection failed')
    conn.state = { ...conn.state, capabilities: ['terminal.agent-id.v1', 'terminal.send-approval-guard.v1'] }
    const image = { ok: true, mimeType: 'image/png', data: 'QUJD' }
    resolve
      .mockReset()
      .mockResolvedValue({ target, readPage: async () => page('/private/same.png'), readImage: async () => image })
    const client = await screen(server.url)
    try {
      const terminalId = 't1'
      client.send({ type: 'terminal.chat', hostId, terminalId, reqId: 'r', action: { kind: 'read', binding: target } })
      await vi.waitFor(() => expect(client.ofType('terminal.conversation')).toHaveLength(1))
      const result = client.ofType('terminal.conversation')[0]!.conversation
      expect(JSON.stringify(result)).not.toContain('/private/')
      const key = result!.items![0]!.imageKey!
      const get = async () =>
        (
          await fetch(server.url + '/api/v1/hosts/' + hostId + '/terminal-image?index=0&key=' + key, { headers: auth })
        ).json()
      expect(await get()).toEqual(image)
      client.send({ type: 'terminal.detach', hostId, terminalId })
      await vi.waitFor(async () => expect(await get()).toEqual({ ok: false }))
    } finally {
      client.ws.close()
    }
  } finally {
    await server.close()
  }
})
