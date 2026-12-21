import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 지금 쓸 runtime과 app. 설치 폴더의 current.json이다. */
export type Current = {
  runtime: string
  app: string
  /** 새 버전이 켜지지 않으면 돌아갈 app. 켜진 뒤 한동안 잘 돌면 launcher가 지운다. */
  previous?: string
  /** previous와 함께 돌아갈 runtime. 없으면 launcher가 기억하는 것이나 지금 것을 쓴다. */
  previousRuntime?: string
  stopped?: boolean
  /** 설치 명령이 launcher를 바꾸려고 멈춘 때(ms). 사용자가 멈춘 것이 아니라서, 오래되면 중단된 것으로 보고 다시 켠다. */
  replacing?: number
}

/** 폴더 이름으로 쓰므로 다른 폴더를 가리킬 수 없는 것만 받는다. */
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-z][0-9a-z.-]{0,39}$/.test(v)

function isCurrent(v: unknown): v is Current {
  const c = v as Partial<Record<keyof Current, unknown>> | null
  return (
    isId(c?.runtime) &&
    isId(c.app) &&
    (c.previous === undefined || isId(c.previous)) &&
    (c.previousRuntime === undefined || isId(c.previousRuntime)) &&
    (c.stopped === undefined || typeof c.stopped === 'boolean') &&
    (c.replacing === undefined || typeof c.replacing === 'number')
  )
}

/** 없거나 깨졌거나 지금 읽을 수 없으면 undefined다. */
export function readCurrent(root: string): Current | undefined {
  try {
    const saved: unknown = JSON.parse(readFileSync(join(root, 'current.json'), 'utf8'))
    return isCurrent(saved) ? saved : undefined
  } catch {
    return undefined
  }
}

export function writeCurrent(root: string, current: Current): void {
  if (!isCurrent(current)) throw new Error('current.json에 쓸 수 없는 값이다')
  const path = join(root, 'current.json')
  mkdirSync(root, { recursive: true })
  writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify(current), { mode: 0o600 })
  rename(`${path}.${process.pid}.tmp`, path)
}

/** launcher를 끝내고 작업을 등록하는 데 걸리는 가장 긴 시간보다 길다. */
const REPLACING_MS = 120_000

/** 켜도 되는 상태로 만들고 알려 준다. 사용자가 멈췄거나 설치 명령이 지금 바꾸는 중이면 false다. */
export function resume(root: string): boolean {
  if (!readCurrent(root)?.stopped) return true
  let on = false
  changeCurrent(root, (now) => {
    on = !now?.stopped || (now.replacing !== undefined && Math.abs(Date.now() - now.replacing) > REPLACING_MS)
    if (!on || !now?.stopped) return undefined
    const { stopped: _stopped, replacing: _replacing, ...current } = now
    return current
  })
  return on
}

/** 잠금을 쥐는 것은 파일 하나를 읽고 쓰는 동안뿐이다. 이보다 오래됐으면 쥔 프로세스가 강제로 끝난 것이다. */
const LOCK_STALE_MS = 5000
const LOCK_POLL_MS = 25

/** 읽고 고쳐 쓰는 동안 launcher, 데몬, 설치 명령이 끼어들지 못하게 한다. change가 undefined를 돌려주면 쓰지 않는다. */
export function changeCurrent(root: string, change: (now: Current | undefined) => Current | undefined): void {
  mkdirSync(root, { recursive: true })
  const lock = join(root, 'current.lock')
  takeLock(lock)
  try {
    const next = change(readCurrent(root))
    if (next) writeCurrent(root, next)
  } finally {
    remove(lock)
  }
}

function takeLock(lock: string): void {
  for (const until = Date.now() + 2 * LOCK_STALE_MS; ; pause(LOCK_POLL_MS)) {
    try {
      return closeSync(openSync(lock, 'wx', 0o600))
    } catch (e) {
      // Windows는 막 지워지는 파일을 EPERM이나 EACCES로 알린다. 정말 쓸 수 없는 폴더면 기다려도 풀리지 않는다.
      if (!['EEXIST', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '') || Date.now() > until)
        throw e
      if (isStale(lock)) remove(lock)
    }
  }
}

function isStale(lock: string): boolean {
  try {
    return Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS
  } catch {
    return false
  }
}

function remove(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // 이미 없거나 누가 검사하는 중이다. 남으면 오래된 잠금으로 보고 지운다.
  }
}

const pause = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** Windows에서는 누가 읽거나 검사하는 중이면 잠깐 바꿀 수 없다. 0.5초까지 다시 해 본다. */
export function rename(from: string, to: string): void {
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(from, to)
    } catch (e) {
      if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      pause(25)
    }
  }
}
