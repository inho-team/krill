import { createHash } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join, resolve } from 'node:path'

/** 켜져 있는 launcher가 지금 돌리는 것 */
export type LauncherStatus = { runtime: string; app: string; ready: boolean }

const ASK_MS = 2000

function endpointOf(root: string): string {
  const full = resolve(root)
  if (process.platform !== 'win32') return join(full, 'l.sock')
  return `\\\\.\\pipe\\krill-launcher-${createHash('sha256').update(full.toLowerCase()).digest('hex').slice(0, 12)}`
}

function connect(root: string): Promise<string | undefined> {
  return new Promise((ok) => {
    let text = ''
    const socket = createConnection(endpointOf(root))
    socket.setTimeout(ASK_MS, () => socket.destroy())
    socket.on('data', (d) => (text += String(d)))
    socket.on('error', (e: NodeJS.ErrnoException) =>
      // 파이프가 잠깐 바쁜 것은 켜져 있는 것이다.
      ok(['ENOENT', 'ECONNREFUSED'].includes(e.code ?? '') ? undefined : text),
    )
    socket.on('close', () => ok(text))
  })
}

/** 켜진 launcher가 없으면 undefined */
export async function askLauncher(root: string): Promise<LauncherStatus | undefined> {
  const until = Date.now() + ASK_MS
  for (;;) {
    const text = await connect(root)
    if (text === undefined) return undefined
    if (text) return JSON.parse(text) as LauncherStatus
    if (Date.now() > until) throw new Error('launcher가 답하지 않는다')
    await new Promise((r) => setTimeout(r, 50))
  }
}

/** 이 설치 폴더의 launcher가 하나만 돌게 하고 상태를 알려 준다. 이미 켜져 있으면 undefined. */
export async function holdLauncher(
  root: string,
  status: () => LauncherStatus,
): Promise<{ release(): Promise<void> } | undefined> {
  const endpoint = endpointOf(root)
  for (let tries = 0; ; tries++) {
    const server = createServer((socket) => {
      socket.on('error', () => undefined)
      socket.end(JSON.stringify(status()))
    })
    const failed = await new Promise<NodeJS.ErrnoException | undefined>((r) => {
      server.once('error', r)
      server.listen(endpoint, () => r(undefined))
    })
    if (!failed) {
      server.on('error', () => undefined)
      return { release: () => new Promise((r) => server.close(() => r())) }
    }
    if (failed.code !== 'EADDRINUSE' || tries > 0) throw failed
    if ((await connect(root)) !== undefined) return undefined
    // 강제로 끝난 launcher가 남긴 소켓 파일(Windows 파이프는 저절로 사라진다).
    if (process.platform !== 'win32') unlinkSync(endpoint)
  }
}
