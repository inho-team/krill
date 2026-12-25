import { joinPath, nameOf, type RemoteFiles } from '@pitter/connections/files'
import type { RemoveCount } from '@pitter/protocol'
import { refuse } from './file-errors.js'

/** 세는 데 오래 걸리면 이만큼에서 멈추고 더 있다고 알린다. */
const COUNT_LIMIT = 20_000
/** 한 폴더에서 함께 보내는 지우기 요청 수. */
const TOGETHER = 16

/** 서버의 뿌리와 홈 폴더, 그 윗폴더는 지우지 않는다. */
function guard(paths: string[], home: string): void {
  for (const path of paths) {
    const clean = path.replace(/\/+$/, '')
    const odd = clean.split('/').some((x) => x === '..' || x === '.')
    if (odd || clean === '' || home === clean || home.startsWith(`${clean}/`))
      throw refuse('denied', '홈 폴더와 그 윗폴더는 지우지 않는다')
  }
}

/** 지울 것을 센다. 링크는 따라가지 않는다. */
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
    if (!stat) throw refuse('not_found', '서버에 그 파일이나 폴더가 없다')
    if (stat.kind === 'dir') count.confirm ??= nameOf(path)
    add(path, stat)
  }
  for (let dir = folders.pop(); dir !== undefined; dir = folders.pop()) {
    if (count.files + count.folders + count.links > COUNT_LIMIT) return { ...count, more: true }
    for (const x of await files.list(dir)) add(joinPath(dir, x.name), x)
  }
  return count
}

/** 안쪽부터 지운다. 링크는 링크만 지운다. */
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
