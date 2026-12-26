import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { HostClient, HostRefused } from '../src/host/client.js'
import { hostAddress, startHost } from '../src/host/process.js'
import { cleanup, conptyDllPath, hostBinary, isAlive, printLine, testDir, testShell, waitFor, win } from './helpers.js'

type OnFinished = (fn: () => Promise<void> | void) => void

async function start(onFinished: OnFinished, dir = testDir()) {
  onFinished(() => cleanup(dir))
  return { dir, ...(await startHost({ binary: hostBinary, dir, idleTimeoutMs: 2000 })) }
}

async function echo(host: { endpoint: string; tokenPath: string }, cwd: string, onFinished: OnFinished) {
  const client = await HostClient.connect({ ...host, startBuffered: false })
  onFinished(() => client.destroy())
  let out = Buffer.alloc(0)
  client.on('data', (ptyId, data) => {
    if (ptyId !== 1) return
    out = Buffer.concat([out, data])
    if (data.includes('\x1b[c')) client.write(1, Buffer.from('\x1b[?61;4c'))
  })
  const env = Object.entries(process.env)
  const size = { cols: 80, rows: 24 }
  await client.call({ op: 'spawn', ptyId: 1, ...testShell(), cwd, env, ...size, ...(win ? { conptyDllPath } : {}) })
  client.write(1, Buffer.from(printLine('한글', '-42')))
  await waitFor(() => expect(out.toString('utf8')).toContain('한글-42'))
  return client
}

test('starts a shell and handles input and output. The host PID is a real process', async ({ onTestFinished }) => {
  const host = await start(onTestFinished)
  const client = await echo(host, host.dir, onTestFinished)
  expect(isAlive(client.hello.pid)).toBe(true)
})

test('the host starts even in a folder with spaces and Korean characters', async ({ onTestFinished }) => {
  const parent = testDir()
  const dir = join(parent, '한글 폴더')
  mkdirSync(dir, { recursive: true })
  onTestFinished(() => cleanup(parent))
  const host = await start(onTestFinished, dir)
  await echo(host, dir, onTestFinished)
})

test('a wrong token is refused', async ({ onTestFinished }) => {
  const { dir, endpoint } = await start(onTestFinished)
  const wrong = join(dir, 'wrong.token')
  writeFileSync(wrong, '0'.repeat(64))
  // On Windows the host writes the reason and drops the pipe right away, so the reason may be lost before it is read.
  await expect(HostClient.connect({ endpoint, tokenPath: wrong, startBuffered: false })).rejects.toThrow(
    win ? /unauthorized|The host did not accept the connection/ : 'unauthorized',
  )
})

test('if the host drops without a reply, the error explains why', async ({ onTestFinished }) => {
  // On Windows, when a daemon is already attached, the pipe closes before the refusal arrives.
  const dir = testDir()
  mkdirSync(dir)
  onTestFinished(() => cleanup(dir))
  const { endpoint, tokenPath } = hostAddress(dir)
  writeFileSync(tokenPath, 'x')
  const server = createServer((s) => s.once('data', () => s.destroy())).listen(endpoint)
  onTestFinished(() => new Promise((r) => server.close(() => r())))
  await expect(HostClient.connect({ endpoint, tokenPath, startBuffered: true })).rejects.toBeInstanceOf(HostRefused)
})

test.skipIf(win)('reports right away that the socket path is too long', async () => {
  const dir = join(testDir(), 'x'.repeat(100))
  await expect(startHost({ binary: hostBinary, dir, idleTimeoutMs: 2000 })).rejects.toThrow('Host socket path too long')
})
