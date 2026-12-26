import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { appId, buildOf } from '../protocol.js'
import { readIfExists } from '../session-log.js'
import { changeCurrent, readCurrent, rename } from './current.js'

export const MAX_APP_BYTES = 8 * 1024 * 1024
/** The content sent does not match its hash. It was corrupted in transit. */
export class BadHash extends Error {}

const sha256Of = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/** Puts the daemon file in app\<id>. The id comes from the content, so another running version is not overwritten. */
export function installApp(root: string, data: Buffer, sha256: string): string {
  if (sha256Of(data) !== sha256) throw new BadHash('The hash of the daemon file does not match')
  const id = appId(sha256)
  const dir = join(root, 'app', id)
  const saved = readIfExists(join(dir, 'daemon.mjs'))
  if (saved && sha256Of(saved) === sha256) return id
  const temp = `${dir}.tmp`
  for (const left of [temp, dir]) removeApp(left)
  mkdirSync(temp, { recursive: true })
  writeFileSync(join(temp, 'daemon.mjs'), data)
  if (sha256Of(readFileSync(join(temp, 'daemon.mjs'))) !== sha256)
    throw new Error('Could not write the daemon file correctly')
  rename(temp, dir)
  return id
}

/** Deletes only files we made. Throws if other files are inside. */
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
      // In use, or contains unknown files. Try again at the next update.
    }
  }
}

/**
 * Tells the launcher to replace the running version with the received file. The return value is the HTTP status.
 * So that an old Pitter app does not downgrade the daemon, files older than the current one or without a number are refused with 412.
 */
export function applyUpdate(
  root: string,
  running: { app: string; build?: number },
  data: Buffer,
  sha256: string,
): 200 | 202 | 400 | 409 | 412 {
  const current = readCurrent(root)
  if (!current) throw new Error('Could not read current.json')
  // Already switching to a version received earlier, or stopping.
  if (current.app !== running.app || current.stopped) return 409
  const intact = sha256Of(data) === sha256
  if (data.length && intact && appId(sha256) === running.app) return 200
  if (intact && running.build !== undefined && (buildOf(data) ?? 0) < running.build) return 412
  try {
    const app = installApp(root, data, sha256)
    let taken = false
    changeCurrent(root, (now) => {
      // The install command or a rollback changed it first while we were receiving.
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
