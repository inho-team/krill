import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  closeTerminal,
  createTerminal,
  OrcaRpcError,
  openTerminalStream,
  resizeForClient,
  sendInput,
  type InputClient,
  type OrcaConnection,
} from '../src/index.js'
import { collector } from './collector.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Phone size (design 6.4): the Pitter server shrinks and restores with resizeForClient. Input must also get through while at phone size.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')

const DESKTOP: InputClient = { id: 'krill-conformance', type: 'desktop' }
const PHONE: InputClient = { id: 'krill-conformance-phone', type: 'mobile' }
let conn: OrcaConnection
let worktreeId: string
const opened: string[] = []

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
})

afterAll(async () => {
  for (const h of opened) {
    await resizeForClient(conn, h, PHONE.id, 'restore').catch(() => undefined)
    await closeTerminal(conn, h).catch(() => undefined)
  }
  if (conn) await destroyScratchWorktrees(conn)
})

async function rig() {
  const { handle } = await createTerminal(conn, worktreeId, 'krill-conformance-phone')
  opened.push(handle)
  const c = collector()
  const stream = await openTerminalStream(conn, handle, { clientId: DESKTOP.id, cols: 100, rows: 30 }, c.sink)
  await c.until(() => c.snapshot() !== undefined, 'first screen')
  return { handle, c, stream }
}

test('phone-fit shrinks then restore returns previous size', async () => {
  const { handle, stream } = await rig()
  try {
    const fit = await resizeForClient(conn, handle, PHONE.id, { cols: 40, rows: 20 })
    expect(fit).toEqual({ mode: 'mobile-fit', cols: 40, rows: 20 })
    const back = await resizeForClient(conn, handle, PHONE.id, 'restore')
    expect(back.mode).toBe('desktop-fit')
    expect(back.cols).toBeGreaterThan(40)
  } finally {
    stream.close()
  }
})

test('input is accepted while phone-fit', async () => {
  const { handle, c, stream } = await rig()
  try {
    await resizeForClient(conn, handle, PHONE.id, { cols: 40, rows: 20 })
    const result: Record<string, string> = {}
    for (const client of [PHONE, DESKTOP]) {
      try {
        await sendInput(conn, handle, `echo phone-${client.type}-$((40+2))\r`, client)
        result[client.type] = 'accepted'
      } catch (e) {
        if (!(e instanceof OrcaRpcError)) throw e
        result[client.type] = `rejected: ${e.code} ${e.message}`.slice(0, 160)
      }
    }
    console.log(`[${hostName}] Input while at phone size:`, JSON.stringify(result))
    const accepted = Object.entries(result).filter(([, v]) => v === 'accepted')
    expect(accepted.length).toBeGreaterThan(0)
    const [type] = accepted[0]!
    await c.until(() => c.output().includes(`phone-${type}-42`), 'output of the accepted input')
  } finally {
    await resizeForClient(conn, handle, PHONE.id, 'restore').catch(() => undefined)
    stream.close()
  }
})
