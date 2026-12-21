import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { changeCurrent, readCurrent, resume, type Current } from './current.js'
import { holdLauncher, type LauncherStatus } from './launcher-status.js'
import { logFile } from './log-file.js'

const HEALTHY_MS = 30_000
const POLL_MS = 2000
const BACKOFF_MS = [1000, 2000, 5000, 15_000, 60_000]
const STOP_MS = 10_000

export type LauncherOptions = {
  /** current.json, runtime, app이 있는 설치 폴더 */
  root: string
  dataDir: string
  /** 새 데몬이 이 안에 ready를 보내고, 그 뒤로도 이만큼 돌아야 되돌리지 않는다. */
  healthyMs?: number
  pollMs?: number
  backoffMs?: number[]
  /** 데몬에 더 넘길 인자 */
  args?: string[]
}

const win = process.platform === 'win32'
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const same = (a: Current, b: Current) => a.runtime === b.runtime && a.app === b.app && !a.stopped === !b.stopped

/**
 * current.json이 가리키는 데몬을 켜 두고, 바뀌면 새 버전으로 바꾸고, 새 버전이 켜지지 않으면 되돌린다.
 * 셸은 호스트가 쥐고 있어 데몬이 바뀌어도 이어진다. stopped가 되거나 다른 launcher가 켜져 있으면 끝난다.
 */
export async function runLauncher(opts: LauncherOptions): Promise<void> {
  mkdirSync(opts.root, { recursive: true })
  // 바꾸는 중에 예약 작업이 켰으면, 앞 launcher를 아직 묻고 있을 이름(launcher.id)을 바꾸기 전에 끝난다.
  if (!resume(opts.root)) return
  const status: LauncherStatus = { runtime: '', app: '', ready: false }
  const hold = await holdLauncher(opts.root, () => status)
  if (!hold) return
  try {
    await watch(opts, status)
  } finally {
    await hold.release()
  }
}

async function watch(opts: LauncherOptions, status: LauncherStatus): Promise<void> {
  const { root, healthyMs = HEALTHY_MS, pollMs = POLL_MS, backoffMs = BACKOFF_MS } = opts
  const write = logFile(join(root, 'daemon.log'))
  const log = (line: string) => write(`${new Date().toISOString()} launcher: ${line}\n`)
  /** 마지막으로 읽은 제대로 된 값. 파일이 깨지면 이것을 계속 쓴다. */
  let want: Current | undefined
  /** 바뀌기 직전의 runtime. 앞 버전으로 되돌릴 때 함께 되돌린다. */
  const ranOn = new Map<string, string>()
  let failures = 0
  const read = () => (want = readCurrent(root) ?? want)

  for (;;) {
    const now = read()
    if (now?.stopped) return log('멈춘다')
    if (!now) {
      await sleep(pollMs)
      continue
    }
    const { child, exited, isReady, stop } = start(opts, now, write)
    Object.assign(status, { runtime: now.runtime, app: now.app, ready: false })
    log(`${now.app} 시작`)
    const startedAt = Date.now()
    let readyAt: number | undefined
    let settled = false
    let ended = false
    void exited.then(() => (ended = true))
    let next = now
    while (!ended && same(next, now) && (readyAt !== undefined || Date.now() - startedAt < healthyMs)) {
      await Promise.race([exited, sleep(pollMs)])
      if (readyAt === undefined && isReady()) {
        readyAt = Date.now()
        status.ready = true
      }
      // ready를 보내고 바로 죽는 버전도 있다. 한동안 잘 돌아야 앞 버전을 잊는다.
      if (!settled && !ended && readyAt !== undefined && Date.now() - readyAt >= healthyMs) {
        settled = true
        failures = 0
        changeCurrent(root, (saved) => {
          if (!saved?.previous || !same(saved, now)) return undefined
          const { previous: _previous, previousRuntime: _previousRuntime, ...settledOn } = saved
          return settledOn
        })
      }
      next = read()!
    }

    status.ready = false
    if (!ended) {
      if (same(next, now)) log(`${now.app}가 ${healthyMs / 1000}초 안에 켜지지 않았다`)
      await stop()
      next = read()!
    } else log(`${now.app}가 끝났다: ${child.exitCode ?? child.signalCode}`)
    if (!same(next, now)) {
      ranOn.set(now.app, now.runtime)
      failures = 0
      continue
    }
    const { previous, previousRuntime } = next
    if (!settled && previous) {
      const runtime = previousRuntime ?? ranOn.get(previous) ?? now.runtime
      log(`${previous}로 되돌린다`)
      // 그사이 다른 버전을 받았거나 멈추라고 했으면 그쪽을 따른다.
      changeCurrent(root, (saved) => (!saved || same(saved, now) ? { runtime, app: previous } : undefined))
      failures = 0
      continue
    }
    const until = Date.now() + backoffMs[Math.min(failures++, backoffMs.length - 1)]!
    while (Date.now() < until && same(read()!, now)) await sleep(Math.min(pollMs, Math.max(until - Date.now(), 1)))
  }
}

function start(opts: LauncherOptions, { runtime, app }: Current, write: (data: Buffer | string) => void) {
  const at = join(opts.root, 'runtime', runtime)
  const node = join(at, 'node.exe')
  const child: ChildProcess = spawn(
    existsSync(node) ? node : process.execPath,
    [
      join(opts.root, 'app', app, 'daemon.mjs'),
      'serve',
      '--dir',
      opts.dataDir,
      '--binary',
      join(at, 'bin', win ? 'orca-terminal-host.exe' : 'orca-terminal-host'),
      ...(win ? ['--conpty', join(at, 'bin', 'conpty', 'conpty.dll')] : []),
      ...(opts.args ?? []),
    ],
    { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true },
  )
  let ready = false
  for (const s of [child.stdout, child.stderr]) s?.on('data', write)
  child.on('message', (m) => (ready ||= (m as { type?: unknown } | null)?.type === 'ready'))
  const exited = new Promise<void>((r) => {
    child.once('exit', () => r())
    child.on('error', (e) => {
      write(`${e.message}\n`)
      // 띄우지 못했으면 exit가 오지 않는다.
      if (child.pid === undefined) r()
    })
  })
  const stop = async () => {
    if (child.connected) child.send({ type: 'stop' }, () => undefined)
    const timer = setTimeout(() => child.kill('SIGKILL'), STOP_MS)
    await exited
    clearTimeout(timer)
  }
  return { child, exited, stop, isReady: () => ready }
}
