import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'

/** 폴더 안에서 겹치지 않는 저장 경로. taken은 받는 중이라 아직 파일이 없는 경로다. */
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
