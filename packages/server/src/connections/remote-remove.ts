import { joinPath, nameOf, trimEnd, type RemoteFiles } from '@pitter/connections/files'
import type { RemoveCount } from '@pitter/protocol'
import { refuse } from './file-errors.js'

/** If counting takes long, stop at this many and say there is more. */
const COUNT_LIMIT = 20_000
/** Number of delete requests sent together in one folder. */
const TOGETHER = 16

/** Does not delete the server's root, the home folder or the folders above it. */
function guard(paths: string[], home: string): void {
  for (const path of paths) {
    const clean = trimEnd(path)
    const odd = clean.split('/').some((x) => x === '..' || x === '.')
    if (odd || clean === '' || home === clean || home.startsWith(`${clean}/`))
      throw refuse('denied', 'The home folder and the folders above it are not deleted')
  }
}

/** Counts what will be deleted. Does not follow links. */
export async function countRemoval(files: RemoteFiles, paths: string[], home: string): Promise<RemoveCount> {
  guard(paths, home)
  const count: RemoveCount = { files: 0, folders: 0, links: 0, bytes: 0, more: false }
  const folders: string[] = []
  const add = (path: string, x: { kind: string; size: number }) => {
    if (x.kind === 'dir') {
      count.folders++
      folders.push(path)
    } else if (x.kind === 'link') count.links++
    else {
      count.files++
      count.bytes += x.size
    }
  }
  for (const path of paths) {
    const stat = await files.lstat(path)
    if (!stat) throw refuse('not_found', 'That file or folder does not exist on the server')
    if (stat.kind === 'dir') count.confirm ??= nameOf(path)
    add(path, stat)
  }
  for (let dir = folders.pop(); dir !== undefined; dir = folders.pop()) {
    if (count.files + count.folders + count.links > COUNT_LIMIT) return { ...count, more: true }
    for (const x of await files.list(dir)) add(joinPath(dir, x.name), x)
  }
  return count
}

/** Deletes from the inside out. For a link, deletes only the link. */
export async function removeAll(files: RemoteFiles, paths: string[], home: string): Promise<void> {
  guard(paths, home)
  const remove = async (path: string, kind: string): Promise<void> => {
    if (kind !== 'dir') return files.unlink(path)
    const inside = await files.list(path)
    for (const x of inside.filter((i) => i.kind === 'dir')) await remove(joinPath(path, x.name), 'dir')
    const rest = inside.filter((i) => i.kind !== 'dir')
    for (let i = 0; i < rest.length; i += TOGETHER)
      await Promise.all(rest.slice(i, i + TOGETHER).map((x) => files.unlink(joinPath(path, x.name))))
    await files.rmdir(path)
  }
  for (const path of paths) {
    const stat = await files.lstat(path)
    if (stat) await remove(path, stat.kind)
  }
}
