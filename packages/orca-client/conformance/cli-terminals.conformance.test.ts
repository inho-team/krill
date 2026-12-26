import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  closeTerminalChecked,
  createTerminalOnce,
  listTerminalsPage,
  readTerminal,
  sendToTerminal,
  terminalOccupant,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { destroyScratchWorktrees, prepareScratchWorktree } from './scratch.js'

// Calls used by pitter terminal. Touches only terminals created in the test worktree.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')

let conn: OrcaConnection
let worktreeId: string
const made: string[] = []
const wait = { timeout: 30_000, interval: 500 }

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  worktreeId = (await prepareScratchWorktree(conn)).id
})

afterAll(async () => {
  for (const h of made) await closeTerminalChecked(conn, h).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

const output = async (handle: string) => (await readTerminal(conn, { handle, limit: 200, screen: false })).lines
const live = async () =>
  (await listTerminalsPage(conn)).terminals.filter((t) => t.worktreeId === worktreeId && t.live).map((t) => t.handle)
async function make(command?: string) {
  const { handle } = await createTerminalOnce(conn, {
    worktreeId,
    requestId: randomUUID(),
    adopt: false,
    ...(command ? { command } : {}),
  })
  made.push(handle)
  return handle
}

test('the same request creates only one terminal', { timeout: 90_000 }, async () => {
  const before = await live()
  const a = { worktreeId, requestId: randomUUID(), title: 'krill test', command: 'echo KRILL_42' }
  const first = await createTerminalOnce(conn, { ...a, adopt: false })
  made.push(first.handle)
  expect(await createTerminalOnce(conn, { ...a, adopt: true })).toEqual(first)
  expect((await live()).filter((h) => !before.includes(h))).toEqual([first.handle])
  // The command also runs only once. Counts only result lines, leaving out the line echoed at the prompt.
  await expect
    .poll(async () => (await output(first.handle)).filter((l) => l.trim() === 'KRILL_42').length, wait)
    .toBe(1)
})

test('types, interrupts and closes', { timeout: 120_000 }, async () => {
  const handle = await make()
  const says = (line: string) =>
    expect
      .poll(async () => (await output(handle)).some((l) => l.trim() === line), { ...wait, message: line })
      .toBe(true)
  await expect.poll(() => terminalOccupant(conn, handle), wait).toBe('none')
  await sendToTerminal(conn, handle, { text: 'echo SENT_2', enter: true })
  await says('SENT_2')
  await sendToTerminal(conn, handle, { text: 'sleep 600', enter: false })
  await sendToTerminal(conn, handle, { enter: true })
  await new Promise((r) => setTimeout(r, 1500))
  expect(await terminalOccupant(conn, handle)).toBe('none')
  const before = (await output(handle)).length
  await sendToTerminal(conn, handle, { interrupt: true })
  // PowerShell sometimes drops text received right after Ctrl+C. As the skill instructs, type after the prompt returns.
  await expect.poll(async () => (await output(handle)).length, wait).toBeGreaterThan(before)
  await new Promise((r) => setTimeout(r, 1000))
  await sendToTerminal(conn, handle, { text: 'echo BACK_3', enter: true })
  await says('BACK_3')
  expect((await readTerminal(conn, { handle, limit: 200, screen: true })).lines.join('\n')).toContain('BACK_3')
  expect(await closeTerminalChecked(conn, handle)).toBe(true)
  await expect.poll(live, wait).not.toContain(handle)
})

test('quickly judges a terminal running node, such as a dev server', { timeout: 60_000 }, async () => {
  const handle = await make('node -e "setInterval(Date,1000)"')
  await new Promise((r) => setTimeout(r, 4000))
  const at = Date.now()
  expect(await terminalOccupant(conn, handle)).toBe('none')
  // Must stay within the list's limit (3 seconds).
  expect(Date.now() - at).toBeLessThan(3000)
})

test('recognizes a terminal running an agent', { timeout: 120_000 }, async () => {
  const handle = await make('claude')
  await expect.poll(() => terminalOccupant(conn, handle), { ...wait, timeout: 60_000 }).toBe('agent')
})
