import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import type { FileKind, FolderListing, RemoteEntry } from '@pitter/protocol'
import { refuse } from './file-errors.js'

export const kindOf = (s: Stats): FileKind =>
  s.isFile() ? 'file' : s.isDirectory() ? 'dir' : s.isSymbolicLink() ? 'link' : 'other'

/** 이 컴퓨터의 폴더. 없으면 홈 폴더다. */
export async function listLocal(path = homedir()): Promise<FolderListing> {
  if (!isAbsolute(path)) throw refuse('not_found', '이 컴퓨터의 절대 경로가 필요하다')
  const real = await realpath(path)
  const names = await readdir(real)
  // 읽는 사이에 사라진 것은 뺀다.
  const found = await Promise.all(names.map((name) => entry(join(real, name), name).catch(() => undefined)))
  const parent = dirname(real)
  return {
    path: real,
    ...(parent === real ? {} : { parent }),
    entries: found.filter((x) => x !== undefined),
  }
}

async function entry(path: string, name: string): Promise<RemoteEntry> {
  const s = await lstat(path)
  const kind = kindOf(s)
  const target = kind === 'link' ? await stat(path).then(targetOf, () => undefined) : undefined
  return {
    name,
    kind,
    size: s.size,
    modifiedAt: Math.max(0, Math.floor(s.mtimeMs)),
    ...(process.platform === 'win32' ? {} : { mode: s.mode & 0o7777 }),
    ...(target ? { target } : {}),
  }
}
const targetOf = (s: Stats): 'file' | 'dir' | 'other' => (s.isFile() ? 'file' : s.isDirectory() ? 'dir' : 'other')
