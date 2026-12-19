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

test('셸을 띄우고 입출력한다. 호스트 PID는 실제 프로세스다', async ({ onTestFinished }) => {
  const host = await start(onTestFinished)
  const client = await echo(host, host.dir, onTestFinished)
  expect(isAlive(client.hello.pid)).toBe(true)
})

test('공백과 한글이 든 폴더에서도 호스트가 시작된다', async ({ onTestFinished }) => {
  const parent = testDir()
  const dir = join(parent, '한글 폴더')
  mkdirSync(dir, { recursive: true })
  onTestFinished(() => cleanup(parent))
  const host = await start(onTestFinished, dir)
  await echo(host, dir, onTestFinished)
})

test('틀린 토큰은 거절된다', async ({ onTestFinished }) => {
  const { dir, endpoint } = await start(onTestFinished)
  const wrong = join(dir, 'wrong.token')
  writeFileSync(wrong, '0'.repeat(64))
  // Windows에서는 호스트가 이유를 쓰고 바로 파이프를 끊어, 읽기 전에 이유가 버려질 수 있다.
  await expect(HostClient.connect({ endpoint, tokenPath: wrong, startBuffered: false })).rejects.toThrow(
    win ? /unauthorized|호스트가 연결을 받지 않았다/ : 'unauthorized',
  )
})

test('호스트가 답 없이 끊으면 이유를 알 수 있는 오류를 낸다', async ({ onTestFinished }) => {
  // Windows에서는 이미 데몬이 붙어 있을 때 거절 답이 오기 전에 파이프가 닫힌다.
  const dir = testDir()
  mkdirSync(dir)
  onTestFinished(() => cleanup(dir))
  const { endpoint, tokenPath } = hostAddress(dir)
  writeFileSync(tokenPath, 'x')
  const server = createServer((s) => s.once('data', () => s.destroy())).listen(endpoint)
  onTestFinished(() => new Promise((r) => server.close(() => r())))
  await expect(HostClient.connect({ endpoint, tokenPath, startBuffered: true })).rejects.toBeInstanceOf(HostRefused)
})

test.skipIf(win)('소켓 경로가 너무 길면 바로 알린다', async () => {
  const dir = join(testDir(), 'x'.repeat(100))
  await expect(startHost({ binary: hostBinary, dir, idleTimeoutMs: 2000 })).rejects.toThrow('소켓 경로가 너무 길다')
})
