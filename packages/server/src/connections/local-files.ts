import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import type { FileKind, FolderListing, RemoteEntry } from '@pitter/protocol'
import { refuse } from './file-errors.js'

export const kindOf = (s: Stats): FileKind =>
  s.isFile() ? 'file' : s.isDirectory() ? 'dir' : s.isSymbolicLink() ? 'link' : 'other'

/** A folder on this computer. The home folder if missing. */
export async function listLocal(path = homedir()): Promise<FolderListing> {
  if (!isAbsolute(path)) throw refuse('not_found', 'An absolute path on this computer is required')
  const real = await realpath(path)
  const names = await readdir(real)
  // Leave out what disappeared while reading.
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
