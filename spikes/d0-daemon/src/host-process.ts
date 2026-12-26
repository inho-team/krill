import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'
import { join, resolve } from 'node:path'

const READY_TIMEOUT_MS = 30_000
/** Errors that occur when the host is not up yet or while it swaps pipe instances. Retrying is enough. */
const TRANSIENT = new Set(['ENOENT', 'EBUSY', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'])
/** Exit code when another host took the same address first. */
const EXIT_OCCUPIED = 2

export type HostAddress = { endpoint: string; tokenPath: string; pidPath: string }

export function hostAddress(dir: string): HostAddress {
  const full = resolve(dir)
  const hash = createHash('sha256').update(full).digest('hex').slice(0, 12)
  return {
    endpoint: process.platform === 'win32' ? `\\\\.\\pipe\\krill-d0-${hash}` : join(full, 'h.sock'),
    tokenPath: join(full, 'host.token'),
    pidPath: join(full, 'host.pid'),
  }
}

function connectOnce(endpoint: string): Promise<Socket> {
  return new Promise((ok, fail) => {
    const socket = createConnection(endpoint)
    socket.once('error', fail)
    socket.once('connect', () => {
      socket.off('error', fail)
      ok(socket)
    })
  })
}

/** Retries only passing errors. If stop() gives a value, ends right away with that error. */
export async function connectHost(endpoint: string, timeoutMs: number, stop?: () => Error | undefined): Promise<Socket> {
  const until = Date.now() + timeoutMs
  for (;;) {
    try {
      return await connectOnce(endpoint)
    } catch (e) {
      const stopped = stop?.()
      if (stopped) throw stopped
      if (!TRANSIENT.has((e as NodeJS.ErrnoException).code ?? '') || Date.now() > until) throw e
      await new Promise((r) => setTimeout(r, 30))
    }
  }
}

function ensureToken(path: string): void {
  try {
    writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
}

/** Uses the host as is if it is running, and otherwise starts it as a detached process. */
export async function startHost(opts: {
  binary: string
  dir: string
  idleTimeoutMs: number
}): Promise<{ endpoint: string; tokenPath: string; pid: number }> {
  mkdirSync(opts.dir, { recursive: true, mode: 0o700 })
  const { endpoint, tokenPath, pidPath } = hostAddress(opts.dir)
  ensureToken(tokenPath)

  const running = await connectOnce(endpoint).catch(() => undefined)
  if (running) {
    running.destroy()
  } else {
    let failed: Error | undefined
    const child = spawn(
      opts.binary,
      [
        '--listen',
        endpoint,
        '--token-file',
        tokenPath,
        '--pid-file',
        pidPath,
        '--idle-timeout-ms',
        String(opts.idleTimeoutMs),
        // If the host dies, clean up the shells too. This does not depend on whether the daemon is alive.
        ...(process.platform === 'win32' ? ['--kill-on-close-job'] : []),
      ],
      { cwd: opts.dir, detached: true, stdio: 'ignore', windowsHide: true },
    )
    child.once('error', (e) => (failed = e))
    child.once('exit', (code) => {
      if (code !== EXIT_OCCUPIED) failed = new Error(`the host ended right after starting: ${code}`)
    })
    child.unref()
    ;(await connectHost(endpoint, READY_TIMEOUT_MS, () => failed)).destroy()
  }
  return { endpoint, tokenPath, pid: await readPid(pidPath) }
}

/** The host writes the pid file after opening the address, so wait briefly. */
async function readPid(path: string): Promise<number> {
  for (let i = 0; ; i++) {
    try {
      return Number(JSON.parse(readFileSync(path, 'utf8')).pid)
    } catch (e) {
      if (i >= 100) throw e
      await new Promise((r) => setTimeout(r, 20))
    }
  }
}
