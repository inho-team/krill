import { beforeEach, expect, test, vi } from 'vitest'

const calls: { method: string; params: Record<string, unknown> }[] = []
let reply: unknown
vi.mock('../src/rpc.js', async (orig) => {
  const real = await orig<typeof import('../src/rpc.js')>()
  return {
    ...real,
    ensureClientHome: () => {},
    // listing calls callOrca inside the same module, so callOrca is replaced (the shape check is the real expectShape).
    callOrca: async (_conn: unknown, method: string, params: Record<string, unknown>, schema: unknown) => {
      calls.push({ method, params })
      const { expectShape } = await import('../src/expect-shape.js')
      return expectShape(method, reply, schema as never)
    },
  }
})

const { resizeForClient, sendInput } = await import('../src/listing.js')

beforeEach(() => {
  calls.length = 0
  reply = { terminal: { handle: 't1', cols: 40, rows: 20, previousCols: 120, previousRows: 40, mode: 'mobile-fit' } }
})

test('resize sends mobile-fit with client id', async () => {
  const r = await resizeForClient({}, 't1', 'krill-phone', { cols: 40, rows: 20 })
  expect(calls[0]).toEqual({
    method: 'terminal.resizeForClient',
    params: { terminal: 't1', mode: 'mobile-fit', cols: 40, rows: 20, clientId: 'krill-phone' },
  })
  expect(r).toEqual({ mode: 'mobile-fit', cols: 40, rows: 20 })
})

test('restore sends restore mode', async () => {
  reply = {
    terminal: { handle: 't1', cols: 120, rows: 40, previousCols: null, previousRows: null, mode: 'desktop-fit' },
  }
  const r = await resizeForClient({}, 't1', 'krill-phone', 'restore')
  expect(calls[0]!.params).toEqual({ terminal: 't1', mode: 'restore', clientId: 'krill-phone' })
  expect(r).toEqual({ mode: 'desktop-fit', cols: 120, rows: 40 })
})

test('unexpected resize reply raises with method', async () => {
  reply = { terminal: { handle: 't1' } }
  await expect(resizeForClient({}, 't1', 'krill-phone', 'restore')).rejects.toThrow(/terminal\.resizeForClient/)
})

test('input goes with the given client type', async () => {
  reply = { send: { accepted: true } }
  await sendInput({}, 't1', 'ls', { id: 'krill-phone', type: 'mobile' })
  expect(calls[0]!.params).toMatchObject({ client: { id: 'krill-phone', type: 'mobile' } })
})
