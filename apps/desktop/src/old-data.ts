// Copies the data folder from when the app was named krill to the new folder once. The original is not deleted.
import { execFileSync } from 'node:child_process'
import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmdirSync,
  rmSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * Not copied: locks and connection info of a running app, caches that are rebuilt, and daemons still running from the old folder.
 * cloudflared.pid is copied. If a tunnel is left, the new app cleans it up.
 */
const SKIP =
  /^(Singleton.*|lockfile|DevToolsActivePort|cli\.json|daemon|daemon-data|cli|Cache|Code Cache|GPUCache|GPUPersistentCache|Dawn.*|Graphite.*|ShaderCache|GrShaderCache)$/

/** Lock left by a running app (macOS). The link points to `<device>-<pid>`. */
function running(dir: string): boolean {
  let pid: number
  try {
    pid = Number(/-(\d+)$/.exec(readlinkSync(join(dir, 'SingletonLock')))?.[1])
  } catch {
    return false
  }
  if (!pid) return false
  try {
    // Another program may be using the pid of a lock left by a crash, so check the name too.
    return /pitter|krill/i.test(execFileSync('/bin/ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' }))
  } catch {
    return false
  }
}

/** Whether the new folder is already in use. Distinguishes it from the empty folder Electron creates first. */
const used = (dir: string) =>
  ['pitter.db', 'krill.db', 'remote.json', 'window-state.json'].some((f) => existsSync(join(dir, f)))

/**
 * 'copied' means copied, 'none' nothing to do, 'running' the old app is running so it cannot be copied.
 * Everything is copied next to it and then renamed, so a half-copied folder is never used even if interrupted.
 */
export function copyOldData(from: string, to: string): 'copied' | 'none' | 'running' {
  if (used(to) || !used(from)) return 'none'
  if (running(from)) return 'running'
  const next = join(dirname(to), `${basename(to)}.next`)
  rmSync(next, { recursive: true, force: true })
  mkdirSync(next, { mode: 0o700 })
  for (const name of readdirSync(from))
    if (!SKIP.test(name))
      // On the same disk the contents are shared (APFS), so even a large downloads folder finishes at once.
      cpSync(join(from, name), join(next, name), {
        recursive: true,
        mode: constants.COPYFILE_FICLONE,
        preserveTimestamps: true,
        verbatimSymlinks: true,
      })
  // The folder Electron creates first holds only things that are rebuilt. Even so, move it aside instead of deleting it.
  if (existsSync(to)) {
    if (readdirSync(to).length) renameSync(to, `${to}.empty-${Date.now()}`)
    else rmdirSync(to)
  }
  renameSync(next, to)
  return 'copied'
}
