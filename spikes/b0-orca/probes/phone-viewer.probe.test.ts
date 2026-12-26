import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { callRaw } from '../src/connect.js'
import { loadHost } from '../src/hosts.js'
import {
  closeTerminal,
  createScratchTerminal,
  openTerminalStream,
  resizeForClient,
  sendLine,
  type TerminalStream
} from '../src/terminal.js'
import { observe, probeHost } from './observe.js'

// orca sees one krill pairing as one device. Whether input is allowed while at phone size varies by state (B0 observation),
// so the size is checked with the resizeForClient response and the desktop subscription's fit-override-changed frame instead of input.
const hostName = probeHost()
const host = loadHost(hostName)
const worktree = process.env.B0_WORKTREE
if (!worktree) throw new Error('Set the test worktree ID with the B0_WORKTREE environment variable.')
const binary = { terminalBinaryStream: 1 } as const

type Rig = { handle: string; reader: TerminalStream; phoneId: string }
const rigs: Rig[] = []

async function rig(): Promise<Rig> {
  const handle = await createScratchTerminal(host, worktree!)
  const reader = await openTerminalStream(host, handle, { clientId: 'krill-b0-reader', type: 'desktop' })
  await reader.firstFrame
  const r = { handle, reader, phoneId: `krill-b0-phone-${randomUUID().slice(0, 8)}` }
  rigs.push(r)
  return r
}

afterEach(async () => {
  for (const r of rigs.splice(0)) {
    r.reader.close()
    await resizeForClient(host, r.handle, r.phoneId, 'restore').catch(() => undefined)
    await closeTerminal(host, r.handle).catch(() => undefined)
  }
})

async function phone(r: Rig): Promise<TerminalStream> {
  const s = await openTerminalStream(host, r.handle, { clientId: r.phoneId, type: 'mobile', capabilities: binary })
  await s.firstFrame
  return s
}

test('mobile subscribe without binary capability is refused', async () => {
  const r = await rig()
  let error: unknown
  try {
    const s = await openTerminalStream(host, r.handle, { clientId: r.phoneId, type: 'mobile' })
    await s.firstFrame
    s.close()
  } catch (e) {
    error = e
  }
  expect(String(error)).toContain('binary_terminal_stream_required')
})

test('mobile subscribe with terminalBinaryStream is acknowledged (output delivery observed)', async () => {
  const r = await rig()
  const s = await openTerminalStream(host, r.handle, { clientId: r.phoneId, type: 'mobile', capabilities: binary })
  try {
    const first = (await s.firstFrame) as { type?: string }
    expect(first.type).toBe('subscribed')
    const m = `krill-b0-${randomUUID().slice(0, 8)}`
    await sendLine(host, r.handle, `echo ${m}`)
    const received = await s.waitFor(m, 5000).then(() => true, () => false)
    observe(hostName, 'phone-frames', {
      outputReceived: received,
      frames: s.frames.slice(0, 5).map((f) =>
        typeof f === 'object' && f && 'binary' in f ? f : { keys: Object.keys(f as object), type: (f as { type?: string }).type }
      )
    })
  } finally {
    s.close()
  }
})

type FitResult = { terminal: { cols: number; rows: number; previousCols?: number | null; previousRows?: number | null; mode: string } }
const isFit = (mode: string, cols: number, rows: number) => (f: Record<string, unknown>) =>
  f.type === 'fit-override-changed' && f.mode === mode && f.cols === cols && f.rows === rows

test('mobile-fit shrinks the pty to phone size', async () => {
  const r = await rig()
  const s = await phone(r)
  try {
    const fit = (await resizeForClient(host, r.handle, r.phoneId, { cols: 40, rows: 20 })) as FitResult
    expect(fit.terminal).toMatchObject({ mode: 'mobile-fit', cols: 40, rows: 20 })
    await r.reader.waitForFrame(isFit('mobile-fit', 40, 20), 5000)
  } finally {
    s.close()
  }
})

test('restore returns original size', async () => {
  const r = await rig()
  const s = await phone(r)
  try {
    const fit = (await resizeForClient(host, r.handle, r.phoneId, { cols: 40, rows: 20 })) as FitResult
    const restored = (await resizeForClient(host, r.handle, r.phoneId, 'restore')) as FitResult
    expect(restored.terminal.cols).toBe(fit.terminal.previousCols)
    expect(restored.terminal.rows).toBe(fit.terminal.previousRows)
    observe(hostName, 'restore-result', { fit: fit.terminal, restored: restored.terminal })
    await r.reader.waitForFrame((f) => f.type === 'fit-override-changed' && f.mode !== 'mobile-fit' && f.cols === fit.terminal.previousCols, 5000)
  } finally {
    s.close()
  }
})

test('input routing while the phone drives (observed)', async () => {
  const r = await rig()
  const s = await phone(r)
  try {
    await resizeForClient(host, r.handle, r.phoneId, { cols: 40, rows: 20 })
    const attempt = async (client?: { id: string; type: 'desktop' | 'mobile' }) => {
      const res = await callRaw(host.connection, 'terminal.send', { terminal: r.handle, text: 'true', enter: true, ...(client ? { client } : {}) })
      return res.ok ? { accepted: (res.result as { send: { accepted: boolean } }).send.accepted } : { error: res.error.message }
    }
    observe(hostName, 'input-while-phone-drives', {
      noClient: await attempt(),
      desktopClient: await attempt({ id: 'krill-b0-desktop', type: 'desktop' }),
      phoneClient: await attempt({ id: r.phoneId, type: 'mobile' })
    })
  } finally {
    s.close()
  }
})

test('leaving without restore: observe auto-restore timing', async () => {
  const r = await rig()
  const s = await phone(r)
  await resizeForClient(host, r.handle, r.phoneId, { cols: 40, rows: 20 })
  const leftAt = Date.now()
  s.close()
  const restored = await r.reader
    .waitForFrame((f) => f.type === 'fit-override-changed' && f.mode !== 'mobile-fit', 75_000)
    .then((f) => ({ afterSec: Math.round((Date.now() - leftAt) / 1000), frame: f }), () => ({ afterSec: null, note: 'no restore frame within 75 seconds' }))
  observe(hostName, 'auto-restore', restored)
}, 120_000)
