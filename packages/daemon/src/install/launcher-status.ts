import { createHash, randomBytes } from 'node:crypto'
import { unlinkSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { readIfExists } from '../session-log.js'

/** 켜져 있는 launcher가 지금 돌리는 것 */
export type LauncherStatus = { runtime: string; app: string; ready: boolean }

const ASK_MS = 2000

/** 파이프 이름에 섞는 난수. 이 사용자만 읽는 설치 폴더에 두어 다른 사용자가 이름을 먼저 차지하지 못하게 한다. */
export const LAUNCHER_ID = 'launcher.id'

function readId(root: string): string | undefined {
  const id = readIfExists(join(root, LAUNCHER_ID))?.toString('utf8')
  return id && /^[0-9a-f]{32}$/.test(id) ? id : undefined
}

/** 난수를 읽고, 없으면 만든다. 묻는 쪽이 만들면 켜져 있는 launcher를 못 찾으므로 launcher만 부른다. */
export function launcherId(root: string): string {
  const saved = readId(root)
  if (saved) return saved
  const id = randomBytes(16).toString('hex')
  const path = join(root, LAUNCHER_ID)
  try {
    writeFileSync(path, id, { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    // 쓰다 만 파일이면 새로 쓴다.
    if (!readId(root)) writeFileSync(path, id)
  }
  return readId(root)!
}

/** launcher가 듣는 곳. launcher.id가 없으면 D3 launcher가 쓰던 이름이다. macOS 소켓은 0700 폴더 안에 있다. */
export function endpointOf(root: string, platform: string = process.platform): string {
  const full = resolve(root)
  if (platform !== 'win32') return join(full, 'l.sock')
  const hash = createHash('sha256')
    .update(full.toLowerCase() + (readId(root) ?? ''))
    .digest('hex')
  return `\\\\.\\pipe\\krill-launcher-${hash.slice(0, 12)}`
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
  if (process.platform === 'win32') launcherId(root)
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
