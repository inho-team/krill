import { randomUUID } from 'node:crypto'
import { Terminal } from '@xterm/headless'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { loadHost } from '../src/hosts.js'
import {
  closeTerminal,
  createScratchTerminal,
  openTerminalStream,
  sendLine,
  shapeOfFrame,
  snapshotText
} from '../src/terminal.js'
import { observe, probeHost } from './observe.js'

const hostName = probeHost()
const host = loadHost(hostName)
const worktree = process.env.B0_WORKTREE
if (!worktree) throw new Error('Set the test worktree ID with the B0_WORKTREE environment variable.')
let handle = ''

beforeAll(async () => {
  handle = await createScratchTerminal(host, worktree)
})
afterAll(async () => {
  if (handle) await closeTerminal(host, handle).catch(() => undefined)
})

const marker = () => `krill-b0-${randomUUID().slice(0, 8)}`

test('subscribe delivers an initial frame', async () => {
  const stream = await openTerminalStream(host, handle, { clientId: 'krill-b0-desktop', type: 'desktop' })
  try {
    const first = await stream.firstFrame
    observe(hostName, 'terminal-first-frame', shapeOfFrame(first))
    expect(first).toBeTruthy()
  } finally {
    stream.close()
  }
})

test('send echoes a unique marker back on the stream', async () => {
  const stream = await openTerminalStream(host, handle, { clientId: 'krill-b0-desktop', type: 'desktop' })
  try {
    await stream.firstFrame
    const m = marker()
    await sendLine(host, handle, `echo ${m}`)
    await stream.waitFor(`${m}\r\n`, 5000)
  } finally {
    stream.close()
  }
})

test('initial snapshot replays into @xterm/headless', async () => {
  const m = marker()
  const writer = await openTerminalStream(host, handle, { clientId: 'krill-b0-desktop', type: 'desktop' })
  await writer.firstFrame
  await sendLine(host, handle, `echo ${m}`)
  await writer.waitFor(`${m}\r\n`, 5000)
  writer.close()
  const reader = await openTerminalStream(host, handle, { clientId: 'krill-b0-desktop', type: 'desktop' })
  try {
    const first = await reader.firstFrame
    const term = new Terminal({ cols: 100, rows: 30, allowProposedApi: true })
    await new Promise<void>((resolve) => term.write(snapshotText(first), resolve))
    const lines: string[] = []
    for (let i = 0; i < term.buffer.active.length; i++) {
      lines.push(term.buffer.active.getLine(i)?.translateToString(true) ?? '')
    }
    expect(lines.join('\n')).toContain(m)
  } finally {
    reader.close()
  }
})

test('desktop viewport change resizes the pty', async () => {
  const stream = await openTerminalStream(host, handle, {
    clientId: 'krill-b0-desktop',
    type: 'desktop',
    cols: 100,
    rows: 30
  })
  try {
    await stream.firstFrame
    await sendLine(host, handle, 'stty size')
    await stream.waitFor('30 100\r\n', 5000)
  } finally {
    stream.close()
  }
})

test('terminal stream reports close reason', async () => {
  const own = await createScratchTerminal(host, worktree)
  const stream = await openTerminalStream(host, own, { clientId: 'krill-b0-desktop', type: 'desktop' })
  await stream.firstFrame
  await closeTerminal(host, own)
  const ended = await Promise.race([
    stream.closed,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('did not finish within 10 seconds')), 10_000))
  ])
  observe(hostName, 'terminal-close', ended)
  expect(ended.code !== undefined || ended.reason !== undefined).toBe(true)
})
