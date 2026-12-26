import { appendFileSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'

const MAX_BYTES = 1024 * 1024

/** Before exceeding 1 MB, moves the file to `.1` and starts a new one. If logging fails, the work continues. The user folder is written as `~`. */
export function logFile(path: string, home = homedir()): (text: string | Buffer) => void {
  const pattern = homePattern(home)
  let size = 0
  try {
    size = statSync(path).size
  } catch {
    // Not there yet.
  }
  return (text) => {
    const raw = Buffer.from(text)
    const bytes = pattern ? Buffer.from(raw.toString('latin1').replace(pattern, '~'), 'latin1') : raw
    try {
      if (size > 0 && size + bytes.length > MAX_BYTES) {
        renameSync(path, `${path}.1`)
        size = 0
      }
      appendFileSync(path, bytes, { mode: 0o600 })
      size += bytes.length
    } catch {
      // The daemon must run even if the disk is full.
    }
  }
}

/**
 * A pattern matching every way the user folder is written (letter case, `\\` in JSON, % encoding in file: addresses).
 * Treats each byte as one character (latin1), so chunks cut in the middle of a character are left intact.
 */
function homePattern(home: string): RegExp | undefined {
  const names = home.replace(/[\\/]+$/, '').split(/[\\/]+/)
  if (names.length < 2) return undefined
  const byte = (b: number) => {
    const hex = b.toString(16).padStart(2, '0')
    return `(?:\\x${hex}|%${hex})`
  }
  return new RegExp(names.map((n) => [...Buffer.from(n)].map(byte).join('')).join('(?:\\\\{1,2}|/)'), 'gi')
}
