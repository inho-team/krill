import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'

/** A save path that does not collide in the folder. taken are paths still downloading, so no file exists yet. */
export function freePath(dir: string, filename: string, taken: ReadonlySet<string>): string {
  const base = basename(filename)
  const name = !base || base === '.' || base === '..' ? 'download' : base
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 0; ; n++) {
    const path = join(dir, n === 0 ? name : `${stem} (${n})${ext}`)
    if (!taken.has(path) && !existsSync(path)) return path
  }
}
