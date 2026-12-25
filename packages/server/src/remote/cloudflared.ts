// Cloudflare Tunnel 실행기. 원격 관리 터널(토큰 방식)을 `cloudflared tunnel run`으로 띄운다.
// 토큰은 TUNNEL_TOKEN 환경 변수로만 넘겨 프로세스 목록에 드러나지 않게 한다(Cloudflare 문서).
// 연결 상태는 --metrics 서버의 /ready(활성 연결이 있을 때만 200)로 본다.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'

export type CloudflaredState = 'off' | 'missing' | 'starting' | 'ok' | 'error'
export type Cloudflared = {
  /** 토큰으로 띄운다. 이미 떠 있으면 내리고 새 토큰으로 다시 띄운다. */
  start(token: string): void
  stop(): Promise<void>
  status(): { state: CloudflaredState; error?: string }
}

const CANDIDATES = ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared']

export function systemCloudflaredBin(): string | null {
  return CANDIDATES.find((p) => existsSync(p)) ?? null
}

/** 명령이 cloudflared인 프로세스만 확인해 끝낸다(pid 재사용으로 다른 프로세스를 죽이지 않게). */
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
  log(`앞 실행이 남긴 cloudflared(pid ${pid})를 끝낸다`)
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return
  }
  // 끝날 때까지 최대 5초 기다린다.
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
  /** 다시 띄우기 간격(밀리초). 마지막 값에서 멈춘다. */
  backoffMs?: number[]
  /** 띄운 cloudflared의 pid를 적어 두는 파일. Pitter가 죽은 뒤 다음 실행이 고아를 끝낸다. */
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
  // 세대: stop·start가 앞 실행의 늦은 콜백을 무시하게 한다.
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
      // cloudflared는 토큰을 로그에 쓰지 않는다. 끝날 때 이유로 보일 마지막 줄을 남긴다.
      for (const line of d.split('\n')) if (line.trim()) lastErr = line.trim().slice(0, 200)
    })
    // 실행하지 못하면(ENOENT·EACCES) exit 없이 error만 온다. 끝난 것과 같이 다룬다(한 번만).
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
      opts.log(`cloudflared 종료(${why}), ${Math.round(wait / 1000)}초 뒤 다시 시작`)
      retry = setTimeout(() => run(my), wait)
    }
    c.once('error', (e) => ended_(e.message))
    c.once('exit', (code, signal) => ended_(lastErr || `cloudflared가 끝났다(${signal ?? code})`))
    poll = setInterval(() => {
      fetch(`http://127.0.0.1:${port}/ready`, { signal: AbortSignal.timeout(1000) })
        .then((r) => {
          if (my !== gen || child !== c) return
          if (r.ok) {
            if (state !== 'ok') opts.log('cloudflared 연결됨')
            state = 'ok'
            error = undefined
            attempt = 0
          } else if (state === 'ok') state = 'starting'
        })
        .catch(() => {})
    }, pollMs)
  }

  // launch가 실패해도(빈 포트를 못 찾는 등) 처리되지 않은 rejection을 남기지 않는다.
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
