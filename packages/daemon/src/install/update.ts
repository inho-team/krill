import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { appId, buildOf } from '../protocol.js'
import { readIfExists } from '../session-log.js'
import { changeCurrent, readCurrent, rename } from './current.js'

export const MAX_APP_BYTES = 8 * 1024 * 1024
/** 보낸 내용이 해시와 다르다. 전송 중에 깨졌다. */
export class BadHash extends Error {}

const sha256Of = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/** 데몬 파일을 app\<id>에 둔다. id는 내용으로 정해지므로 실행 중인 다른 버전을 덮어쓰지 않는다. */
export function installApp(root: string, data: Buffer, sha256: string): string {
  if (sha256Of(data) !== sha256) throw new BadHash('데몬 파일의 해시가 다르다')
  const id = appId(sha256)
  const dir = join(root, 'app', id)
  const saved = readIfExists(join(dir, 'daemon.mjs'))
  if (saved && sha256Of(saved) === sha256) return id
  const temp = `${dir}.tmp`
  for (const left of [temp, dir]) removeApp(left)
  mkdirSync(temp, { recursive: true })
  writeFileSync(join(temp, 'daemon.mjs'), data)
  if (sha256Of(readFileSync(join(temp, 'daemon.mjs'))) !== sha256) throw new Error('데몬 파일을 제대로 쓰지 못했다')
  rename(temp, dir)
  return id
}

/** 우리가 만든 파일만 지운다. 다른 파일이 들어 있으면 오류가 난다. */
function removeApp(dir: string): void {
  if (readIfExists(join(dir, 'daemon.mjs'))) unlinkSync(join(dir, 'daemon.mjs'))
  try {
    rmdirSync(dir)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}

export function pruneApps(root: string, keep: string[]): void {
  for (const name of readdirSync(join(root, 'app'))) {
    if (keep.includes(name)) continue
    try {
      removeApp(join(root, 'app', name))
    } catch {
      // 쓰고 있거나 모르는 파일이 들었다. 다음 업데이트 때 다시 해 본다.
    }
  }
}

/**
 * 돌고 있는 running을 받은 파일로 바꾸라고 launcher에 알린다. 돌려주는 값은 HTTP 상태다.
 * 오래된 Pitter 앱이 데몬을 낮추지 않게, 지금보다 오래됐거나 번호가 없는 파일은 412로 거절한다.
 */
export function applyUpdate(
  root: string,
  running: { app: string; build?: number },
  data: Buffer,
  sha256: string,
): 200 | 202 | 400 | 409 | 412 {
  const current = readCurrent(root)
  if (!current) throw new Error('current.json을 읽을 수 없다')
  // 앞서 받은 버전으로 바뀌는 중이거나 멈추는 중이다.
  if (current.app !== running.app || current.stopped) return 409
  const intact = sha256Of(data) === sha256
  if (data.length && intact && appId(sha256) === running.app) return 200
  if (intact && running.build !== undefined && (buildOf(data) ?? 0) < running.build) return 412
  try {
    const app = installApp(root, data, sha256)
    let taken = false
    changeCurrent(root, (now) => {
      // 받는 동안 설치 명령이나 되돌리기가 먼저 바꿨다.
      if (now?.app !== running.app || now.stopped) return undefined
      taken = true
      return { runtime: now.runtime, app, previous: running.app }
    })
    if (!taken) return 409
    pruneApps(root, [app, running.app])
    return 202
  } catch (e) {
    if (e instanceof BadHash) return 400
    throw e
  }
}
