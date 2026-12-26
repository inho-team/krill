import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { HostClient, HostRefused } from '../src/host-client.js'
import { startHost } from '../src/host-process.js'
import { BINARY, cleanup, PRINT_MARKER, SHELL, testDir, waitFor } from './helpers.js'

async function start(onFinished: (fn: () => Promise<void>) => void) {
  const dir = testDir()
  onFinished(() => cleanup(dir))
  const host = await startHost({ binary: BINARY, dir, idleTimeoutMs: 2000 })
  return { dir, ...host }
}

test('starts a shell and does input and output', async ({ onTestFinished }) => {
  const { endpoint, tokenPath } = await start(onTestFinished)
  const client = await HostClient.connect({ endpoint, tokenPath, startBuffered: false })
  onTestFinished(() => client.destroy())
  let out = Buffer.alloc(0)
  client.on('data', (ptyId, data) => {
    if (ptyId === 1) out = Buffer.concat([out, data])
  })
  await client.call({ op: 'spawn', ptyId: 1, file: SHELL, args: [], cols: 80, rows: 24, meta: '{"sessionId":"s1"}' })
  client.write(1, Buffer.from(PRINT_MARKER))
  await waitFor(() => expect(out.toString('utf8')).toContain('한글-42'))
})

test('a wrong token is refused', async ({ onTestFinished }) => {
  const { dir, endpoint } = await start(onTestFinished)
  const wrong = join(dir, 'wrong.token')
  writeFileSync(wrong, '0'.repeat(64))
  await expect(HostClient.connect({ endpoint, tokenPath: wrong, startBuffered: false })).rejects.toThrow('unauthorized')
})

test('gives an error that shows the reason if the host drops without an answer', async ({ onTestFinished }) => {
  // On Windows, when a daemon is already attached, the pipe closes before the refusal arrives.
  const dir = testDir()
  mkdirSync(dir)
  onTestFinished(() => cleanup(dir))
  const tokenPath = join(dir, 'token')
  writeFileSync(tokenPath, 'x')
  const server = createServer((s) => s.once('data', () => s.destroy())).listen(join(dir, 'h.sock'))
  onTestFinished(() => void server.close())
  await expect(
    HostClient.connect({ endpoint: join(dir, 'h.sock'), tokenPath, startBuffered: true }),
  ).rejects.toBeInstanceOf(HostRefused)
})
