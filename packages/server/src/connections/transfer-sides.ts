import { lstat, mkdir, readdir, realpath, stat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { basename, isAbsolute, join } from 'node:path'
import { joinPath, nameOf, safeName, type RemoteFiles } from '@pitter/connections/files'
import type { FileKind } from '@pitter/protocol'
import { refuse } from './file-errors.js'
import { kindOf } from './local-files.js'

export type Node = { name: string; kind: FileKind; size: number; modifiedAt: number; mode?: number }

/** 전송의 한쪽. 계획을 세우는 쪽은 서버인지 이 컴퓨터인지 모른다. */
export type Side = {
  list(dir: string): Promise<Node[]>
  /** 링크를 따라간다. */
  stat(path: string): Promise<Node | undefined>
  realpath(path: string): Promise<string>
  mkdir(path: string): Promise<void>
  join(dir: string, name: string): string
  /** 이쪽에 만들 이름. */
  fit(name: string): string
  /** 같은 이름인지 견줄 때 쓴다. */
  key(name: string): string
  /** 경로를 이쪽의 것으로 받아도 되는가. */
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
  // macOS가 풀어 쓴 한글 이름을 합쳐서 올린다. 다른 운영체제에서 자모가 나뉘어 보이지 않게 한다.
  fit: (name) => name.normalize('NFC'),
  key: (name) => name.normalize('NFC'),
  valid: (path) => path.startsWith('/'),
})

const windows = process.platform === 'win32'
/** 대문자와 소문자를 같은 이름으로 보는 운영체제. */
const folds = windows || process.platform === 'darwin'
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

/** Windows가 받지 않는 글자를 `_`로 바꾼다. */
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
    if (!safeName(name)) throw refuse('name', '이 컴퓨터가 받지 않는 이름이 있다')
    return windows ? fitWindows(name) : name
  },
  key: (name) => (folds ? name.normalize('NFC').toLowerCase() : name.normalize('NFC')),
  valid: isAbsolute,
}
