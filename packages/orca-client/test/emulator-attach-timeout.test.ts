import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vitest'

const calls: { method: string; params: unknown; opts: unknown }[] = []
vi.mock('../src/rpc.js', async (orig) => {
  const real = await orig<typeof import('../src/rpc.js')>()
  return {
    ...real,
    callOrca: async (_conn: unknown, method: string, params: unknown, _schema: unknown, opts?: unknown) => {
      calls.push({ method, params, opts })
      return JSON.parse(
        readFileSync(fileURLToPath(new URL('./fixtures/emulator-attach-ios.json', import.meta.url)), 'utf8'),
      ) as unknown
    },
  }
})

const { orcaEmulator, EMULATOR_ATTACH_RPC_TIMEOUT_MS } = await import('../src/emulator.js')

test('attach waits as long as orca boots a device', async () => {
  // orca starts a stopped AVD and waits for the boot to finish inside attach (up to 180 seconds). The default RPC limit of 15 seconds is not enough.
  expect(EMULATOR_ATTACH_RPC_TIMEOUT_MS).toBe(240_000)
  await orcaEmulator.attach({} as never, { device: 'U1', backend: 'ios' })
  await orcaEmulator.attach({} as never, { device: 'U1', backend: 'ios', timeoutMs: 5_000 })
  expect(calls.map((c) => [c.method, c.params, c.opts])).toEqual([
    ['emulator.attach', { device: 'U1', backend: 'ios' }, { timeoutMs: 240_000 }],
    ['emulator.attach', { device: 'U1', backend: 'ios' }, { timeoutMs: 5_000 }],
  ])
})
