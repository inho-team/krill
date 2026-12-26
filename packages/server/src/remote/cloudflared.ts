// Runs Cloudflare Tunnel. Starts a remotely managed tunnel (token method) with `cloudflared tunnel run`.
// The token is passed only in the TUNNEL_TOKEN environment variable so it does not show in the process list (Cloudflare docs).
// The connection state comes from /ready on the --metrics server (200 only while there is an active connection).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'

export type CloudflaredState = 'off' | 'missing' | 'starting' | 'ok' | 'error'
export type Cloudflared = {
  /** Starts with a token. If already running, takes it down and starts again with the new token. */
  start(token: string): void
  stop(): Promise<void>
  status(): { state: CloudflaredState; error?: string }
}

const CANDIDATES = ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared']

export function systemCloudflaredBin(): string | null {
  return CANDIDATES.find((p) => existsSync(p)) ?? null
}

/** Ends the process only after checking that its command is cloudflared (so a reused pid does not kill another process). */
async function reapOrphan(pidFile: string, log: (line: string) => void): Promise<void> {
  let pid: number
  try {
    pid = Number(readFileSync(pidFile, 'utf8').trim())
  } catch {
    return
  }
  if (!Number.isInteger(pid) || pid <= 1) return
  const command = await new Promise<string>((resolve) =>
    execFile('ps', ['-p', String(pid), '-o', 'command='], (err, out) => resolve(err ? '' : out.trim())),
  )
  if (!/cloudflared/.test(command) || !/\btunnel\b/.test(command)) return
  log(`ending cloudflared left by the previous run (pid ${pid})`)
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return
  }
  // Wait up to 5 seconds for it to end.
  for (let i = 0; i < 50; i++) {
    try {
      process.kill(pid, 0)
    } catch {
      return
    }
    await new Promise((r) => setTimeout(r, 100))
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })
}

export function createCloudflared(opts: {
  bin: string | null
  log(line: string): void
  env?: NodeJS.ProcessEnv
  pollMs?: number
  /** Restart intervals (ms). Stays at the last value. */
  backoffMs?: number[]
  /** File that records the pid of the started cloudflared. If Pitter dies, the next run ends the orphan. */
  pidFile?: string
}): Cloudflared {
  const pollMs = opts.pollMs ?? 2000
  const backoff = opts.backoffMs ?? [5000, 10_000, 20_000, 40_000, 60_000]
  let state: CloudflaredState = 'off'
  let error: string | undefined
  let token: string | undefined
  let child: ChildProcess | undefined
  let poll: NodeJS.Timeout | undefined
  let retry: NodeJS.Timeout | undefined
  let attempt = 0
  // Generation: lets stop and start ignore late callbacks of the previous run.
  let gen = 0

  const clear = () => {
    clearInterval(poll)
    clearTimeout(retry)
    poll = retry = undefined
  }

  const kill = async (c: ChildProcess | undefined) => {
    if (!c || c.exitCode !== null || c.signalCode !== null) return
    await new Promise<void>((resolve) => {
      const force = setTimeout(() => c.kill('SIGKILL'), 5000)
      c.once('exit', () => {
        clearTimeout(force)
        resolve()
      })
      c.kill('SIGTERM')
    })
  }

  const launch = async (my: number) => {
    if (opts.pidFile) await reapOrphan(opts.pidFile, opts.log)
    if (my !== gen) return
    const port = await freePort()
    if (my !== gen || !token) return
    const c = spawn(opts.bin!, ['tunnel', '--no-autoupdate', '--metrics', `127.0.0.1:${port}`, 'run'], {
      env: { ...(opts.env ?? process.env), TUNNEL_TOKEN: token },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    child = c
    if (opts.pidFile && c.pid) writeFileSync(opts.pidFile, String(c.pid))
    let lastErr = ''
    c.stderr?.setEncoding('utf8')
    c.stderr?.on('data', (d: string) => {
      // cloudflared does not write the token to its log. Keep the last line to show as the reason when it ends.
      for (const line of d.split('\n')) if (line.trim()) lastErr = line.trim().slice(0, 200)
    })
    // If it cannot run (ENOENT, EACCES), only error arrives, without exit. Treat it like an end (once).
    let ended = false
    const ended_ = (why: string) => {
      if (ended || my !== gen) return
      ended = true
      clearInterval(poll)
      poll = undefined
      state = 'error'
      error = why
      if (child === c) child = undefined
      const wait = backoff[Math.min(attempt, backoff.length - 1)]!
      attempt++
      opts.log(`cloudflared exited (${why}), restarting in ${Math.round(wait / 1000)} seconds`)
      retry = setTimeout(() => run(my), wait)
    }
    c.once('error', (e) => ended_(e.message))
    c.once('exit', (code, signal) => ended_(lastErr || `cloudflared ended (${signal ?? code})`))
    poll = setInterval(() => {
      fetch(`http://127.0.0.1:${port}/ready`, { signal: AbortSignal.timeout(1000) })
        .then((r) => {
          if (my !== gen || child !== c) return
          if (r.ok) {
            if (state !== 'ok') opts.log('cloudflared connected')
            state = 'ok'
            error = undefined
            attempt = 0
          } else if (state === 'ok') state = 'starting'
        })
        .catch(() => {})
    }, pollMs)
  }

  // Even if launch fails (such as finding no free port), leave no unhandled rejection.
  const run = (my: number) => {
    launch(my).catch((e: unknown) => {
      if (my !== gen) return
      state = 'error'
      error = (e as Error).message
    })
  }

  return {
    start(next) {
      if (!opts.bin) {
        state = 'missing'
        error = undefined
        return
      }
      const prev = child
      const my = ++gen
      clear()
      child = undefined
      token = next
      state = 'starting'
      error = undefined
      attempt = 0
      void kill(prev).then(() => run(my))
    },
    async stop() {
      gen++
      clear()
      token = undefined
      const c = child
      child = undefined
      state = 'off'
      error = undefined
      await kill(c)
      if (opts.pidFile) rmSync(opts.pidFile, { force: true })
    },
    status: () => ({ state, ...(error ? { error } : {}) }),
  }
}
