import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'
import { join, resolve } from 'node:path'

const READY_TIMEOUT_MS = 30_000
/** 호스트가 아직 안 떴거나 파이프 인스턴스를 바꾸는 사이에 나는 오류. 다시 시도하면 된다. */
const TRANSIENT = new Set(['ENOENT', 'EBUSY', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'])
/** 다른 호스트가 먼저 같은 주소를 잡았을 때의 종료 코드. */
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

/** 잠깐 나는 오류만 다시 시도한다. stop()이 값을 주면 그 오류로 바로 끝낸다. */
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

/** 호스트가 떠 있으면 그대로 쓰고, 없으면 떼어 놓은 프로세스로 띄운다. */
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
        // 호스트가 죽으면 셸도 함께 정리한다. 데몬의 생사와는 상관없다.
        ...(process.platform === 'win32' ? ['--kill-on-close-job'] : []),
      ],
      { cwd: opts.dir, detached: true, stdio: 'ignore', windowsHide: true },
    )
    child.once('error', (e) => (failed = e))
    child.once('exit', (code) => {
      if (code !== EXIT_OCCUPIED) failed = new Error(`호스트가 시작하자마자 끝났다: ${code}`)
    })
    child.unref()
    ;(await connectHost(endpoint, READY_TIMEOUT_MS, () => failed)).destroy()
  }
  return { endpoint, tokenPath, pid: await readPid(pidPath) }
}

/** 호스트는 주소를 연 뒤에 pid 파일을 쓰므로 잠깐 기다린다. */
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
