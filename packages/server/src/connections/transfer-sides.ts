import { lstat, mkdir, readdir, realpath, stat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { joinPath, nameOf, safeName, type RemoteFiles } from '@pitter/connections/files'
import type { FileKind } from '@pitter/protocol'
import { refuse } from './file-errors.js'
import { kindOf } from './local-files.js'

export type Node = { name: string; kind: FileKind; size: number; modifiedAt: number; mode?: number }

/** One side of a transfer. The planner does not know whether it is the server or this computer. */
export type Side = {
  list(dir: string): Promise<Node[]>
  /** Follows links. */
  stat(path: string): Promise<Node | undefined>
  realpath(path: string): Promise<string>
  mkdir(path: string): Promise<void>
  join(dir: string, name: string): string
  /** The name to create on this side. */
  fit(name: string): string
  /** Used to compare whether names are the same. */
  key(name: string): string
  /** Whether the path can be accepted as this side's. */
  valid(path: string): boolean
}

export const remoteSide = (files: RemoteFiles): Side => ({
  list: (dir) => files.list(dir),
  stat: async (path) => {
    const s = await files.stat(path)
    return s && { ...s, name: nameOf(path) }
  },
  realpath: (path) => files.realpath(path),
  mkdir: (path) => files.mkdir(path),
  join: joinPath,
  // Upload Korean names that macOS decomposed in composed form, so other operating systems do not show the letters split apart.
  fit: (name) => name.normalize('NFC'),
  key: (name) => name.normalize('NFC'),
  valid: (path) => path.startsWith('/'),
})

const windows = process.platform === 'win32'
/** Operating systems that treat upper and lower case as the same name. */
const folds = windows || process.platform === 'darwin'
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

/** Replaces characters Windows does not accept with `_`. */
export function fitWindows(name: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, (x) => '_'.repeat(x.length))
  return RESERVED.test(clean) ? `_${clean}` : clean
}

const nodeOf = (name: string, s: Stats): Node => ({
  name,
  kind: kindOf(s),
  size: s.size,
  modifiedAt: Math.floor(s.mtimeMs),
  ...(windows ? {} : { mode: s.mode & 0o7777 }),
})

export const localSide: Side = {
  list: async (dir) => {
    const out: Node[] = []
    for (const name of await readdir(dir)) if (safeName(name)) out.push(nodeOf(name, await lstat(join(dir, name))))
    return out
  },
  stat: (path) =>
    stat(path).then(
      (s) => nodeOf(basename(path), s),
      (e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return undefined
        throw e
      },
    ),
  realpath: (path) => realpath(path),
  mkdir: async (path) => void (await mkdir(path)),
  join,
  fit: (name) => {
    if (!safeName(name)) throw refuse('name', 'There is a name this computer does not accept')
    return windows ? fitWindows(name) : name
  },
  key: (name) => (folds ? name.normalize('NFC').toLowerCase() : name.normalize('NFC')),
  valid: isAbsolute,
}
