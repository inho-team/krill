import { posix, win32 } from 'node:path'

// 다른 기기의 경로도 다룬다. 이 컴퓨터의 운영체제가 아니라 경로 모양으로 규칙을 고른다.

const windows = (p: string) => /^(?:[A-Za-z]:[\\/]|\\\\)/.test(p)

export const absolute = (p: string) => windows(p) || p.startsWith('/')

/** parent에서 child로 가는 길의 폴더 이름들. 품지 않으면 undefined. */
function below(parent: string, child: string): string[] | undefined {
  if (windows(parent) !== windows(child)) return undefined
  const path = windows(parent) ? win32 : posix
  const r = path.relative(parent, child)
  if (path.isAbsolute(r)) return undefined
  const parts = r.split(path.sep).filter(Boolean)
  return parts[0] === '..' ? undefined : parts
}

export const contains = (parent: string, child: string) => below(parent, child) !== undefined
export const samePath = (a: string, b: string) => below(a, b)?.length === 0
/** parent 아래로 몇 단계인가. 품지 않으면 -1. */
export const depthBelow = (parent: string, child: string) => below(parent, child)?.length ?? -1
