import { posix, win32 } from 'node:path'

// Paths of other devices are handled too. The rules are chosen by the shape of the path, not by this computer's operating system.

const windows = (p: string) => /^(?:[A-Za-z]:[\\/]|\\\\)/.test(p)

export const absolute = (p: string) => windows(p) || p.startsWith('/')

/** Folder names on the way from parent to child. undefined if it is not inside. */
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
/** How many levels below parent. -1 if it is not inside. */
export const depthBelow = (parent: string, child: string) => below(parent, child)?.length ?? -1
