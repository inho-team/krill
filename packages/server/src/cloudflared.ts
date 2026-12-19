// Cloudflare Tunnel 실행기. 원격 관리 터널(토큰 방식)을 `cloudflared tunnel run`으로 띄운다.
// 토큰은 TUNNEL_TOKEN 환경 변수로만 넘겨 프로세스 목록에 드러나지 않게 한다(Cloudflare 문서).
// 연결 상태는 --metrics 서버의 /ready(활성 연결이 있을 때만 200)로 본다.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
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
    const port = await freePort()
    if (my !== gen || !token) return
    const c = spawn(opts.bin!, ['tunnel', '--no-autoupdate', '--metrics', `127.0.0.1:${port}`, 'run'], {
      env: { ...(opts.env ?? process.env), TUNNEL_TOKEN: token },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    child = c
    let lastErr = ''
    c.stderr?.setEncoding('utf8')
    c.stderr?.on('data', (d: string) => {
      // cloudflared는 토큰을 로그에 쓰지 않는다. 오류 줄만 상태 설명으로 남긴다.
      for (const line of d.split('\n')) if (/\bERR\b|error/i.test(line)) lastErr = line.trim().slice(0, 200)
    })
    c.once('error', (e) => {
      if (my !== gen) return
      state = 'error'
      error = e.message
    })
    c.once('exit', (code, signal) => {
      if (my !== gen) return
      clearInterval(poll)
      poll = undefined
      state = 'error'
      error = lastErr || `cloudflared가 끝났다(${signal ?? code})`
      const wait = backoff[Math.min(attempt, backoff.length - 1)]!
      attempt++
      opts.log(`cloudflared 종료(${signal ?? code}), ${Math.round(wait / 1000)}초 뒤 다시 시작`)
      retry = setTimeout(() => void launch(my), wait)
    })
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
      void kill(prev).then(() => launch(my))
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
    },
    status: () => ({ state, ...(error ? { error } : {}) }),
  }
}
