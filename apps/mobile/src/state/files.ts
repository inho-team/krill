import type { FileEntry } from '@pitter/protocol'

/** How to show a file. For text, it must be opened to know whether it is text. */
export type FileKind = 'image' | 'pdf' | 'video' | 'audio' | 'text'

const KINDS: Record<string, FileKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  heic: 'image',
  avif: 'image',
  pdf: 'pdf',
  mp4: 'video',
  m4v: 'video',
  mov: 'video',
  webm: 'video',
  mp3: 'audio',
  m4a: 'audio',
  wav: 'audio',
  ogg: 'audio',
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
/** The lowercase extension. Names that start with a dot have none. */
export const extOf = (path: string) => /[^.]\.([a-z0-9]+)$/i.exec(nameOf(path))?.[1]?.toLowerCase() ?? ''
export const kindOf = (path: string): FileKind => KINDS[extOf(path)] ?? 'text'

/** Folders first; names compare digits as numbers and ignore case. The git folder is not shown. */
export function sortEntries(entries: FileEntry[], dir: string): FileEntry[] {
  return entries
    .filter((e) => !(dir === '' && e.name.toLowerCase() === '.git'))
    .sort(
      (a, b) =>
        Number(b.dir) - Number(a.dir) ||
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    )
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let [n, u] = [bytes / 1024, 0]
  while (n >= 1024 && u < units.length - 1) [n, u] = [n / 1024, u + 1]
  return `${n >= 100 ? Math.round(n) : n.toFixed(1)}${units[u]}`
}

/** Line numbers start at 1. */
export type Lines = { from: number; to: number }

/** Tapping a line selects it. Tapping a selected line clears it, and tapping another extends the selection to that line. */
export function pickLine(now: Lines | undefined, n: number): Lines | undefined {
  if (!now) return { from: n, to: n }
  if (now.from === now.to)
    return n === now.from ? undefined : { from: Math.min(now.from, n), to: Math.max(now.from, n) }
  if (n < now.from) return { from: n, to: now.to }
  if (n > now.to) return { from: now.from, to: n }
  return { from: n, to: n }
}

/** A location notation that agents can follow. */
export const refOf = (path: string, l?: Lines) => (l ? `${path}:${l.from}${l.to === l.from ? '' : `-${l.to}`}` : path)

/** Text to attach to a chat. If lines are selected, they are included. */
export function quoteFor(path: string, lines?: { picked: Lines; text: string[] }): string {
  if (!lines) return `\`${path}\``
  const code = lines.text.slice(lines.picked.from - 1, lines.picked.to).join('\n')
  // Use a fence longer than any ``` in the code.
  const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)))
  return `\`${refOf(path, lines.picked)}\`\n${fence}${extOf(path)}\n${code}\n${fence}`
}

/** Splits a page into lines. A page ends at a line end, so the last empty piece is not a line. */
export function linesOf(content: string): string[] {
  const lines = content.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
  if (lines.at(-1) === '') lines.pop()
  return lines
}
