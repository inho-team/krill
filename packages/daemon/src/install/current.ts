import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 지금 쓸 runtime과 app. 설치 폴더의 current.json이다. */
export type Current = {
  runtime: string
  app: string
  /** 새 버전이 켜지지 않으면 돌아갈 app. 켜진 뒤 한동안 잘 돌면 launcher가 지운다. */
  previous?: string
  stopped?: boolean
}

/** 폴더 이름으로 쓰므로 다른 폴더를 가리킬 수 없는 것만 받는다. */
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-z][0-9a-z.-]{0,39}$/.test(v)

function isCurrent(v: unknown): v is Current {
  const c = v as Partial<Record<keyof Current, unknown>> | null
  return (
    isId(c?.runtime) &&
    isId(c.app) &&
    (c.previous === undefined || isId(c.previous)) &&
    (c.stopped === undefined || typeof c.stopped === 'boolean')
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

/** Windows에서는 누가 읽거나 검사하는 중이면 잠깐 바꿀 수 없다. 0.5초까지 다시 해 본다. */
export function rename(from: string, to: string): void {
  for (let tries = 0; ; tries++) {
    try {
      return renameSync(from, to)
    } catch (e) {
      if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
    }
  }
}
