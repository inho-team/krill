import { createHash, randomBytes } from 'node:crypto'
import { unlinkSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { readIfExists } from '../session-log.js'

/** What the running launcher is running now */
export type LauncherStatus = { runtime: string; app: string; ready: boolean }

const ASK_MS = 2000

/** Random value mixed into the pipe name. Kept in the install folder that only this user can read, so another user cannot take the name first. */
export const LAUNCHER_ID = 'launcher.id'

function readId(root: string): string | undefined {
  const id = readIfExists(join(root, LAUNCHER_ID))?.toString('utf8')
  return id && /^[0-9a-f]{32}$/.test(id) ? id : undefined
}

/** Reads the random value, creating it if missing. Only the launcher calls this, because if the asking side created it, it could not find a running launcher. */
export function launcherId(root: string): string {
  const saved = readId(root)
  if (saved) return saved
  const id = randomBytes(16).toString('hex')
  const path = join(root, LAUNCHER_ID)
  try {
    writeFileSync(path, id, { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    // If the file was only partly written, write it anew.
    if (!readId(root)) writeFileSync(path, id)
  }
  return readId(root)!
}

/** Where the launcher listens. Without launcher.id, it is the name the D3 launcher used. The macOS socket is in a 0700 folder. */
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
      // A briefly busy pipe means it is running.
      ok(['ENOENT', 'ECONNREFUSED'].includes(e.code ?? '') ? undefined : text),
    )
    socket.on('close', () => ok(text))
  })
}

/** undefined if no launcher is running */
export async function askLauncher(root: string): Promise<LauncherStatus | undefined> {
  const until = Date.now() + ASK_MS
  for (;;) {
    const text = await connect(root)
    if (text === undefined) return undefined
    if (text) return JSON.parse(text) as LauncherStatus
    if (Date.now() > until) throw new Error('The launcher does not answer')
    await new Promise((r) => setTimeout(r, 50))
  }
}

/** Lets only one launcher run for this install folder and reports its state. undefined if one is already running. */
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
    // Socket file left by a launcher that was killed (Windows pipes disappear by themselves).
    if (process.platform !== 'win32') unlinkSync(endpoint)
  }
}
