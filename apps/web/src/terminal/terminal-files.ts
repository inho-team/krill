import type { ILinkProvider, Terminal } from '@xterm/xterm'
import { isWideGlyphWrapPadding } from './session-context.js'

export type FileTarget = { path: string; line?: number; column?: number }
type Location = { root?: string | undefined; cwd?: string | undefined }

function localPath(value: string) {
  if (!/^file:\/\//i.test(value)) return value.replaceAll('\\', '/')
  const uri = /^file:\/\/[^/?#]*(\/[^?#]*)$/i.exec(value)
  if (!uri) return ''
  try {
    return decodeURIComponent(uri[1]!).replace(/^\/(?=[a-z]:\/)/i, '')
  } catch {
    return ''
  }
}

function inside(root: string, path: string) {
  const prefix = root.replaceAll('\\', '/').replace(/\/+$/, '') + '/'
  if (!prefix.startsWith('/') && !/^[a-z]:\//i.test(prefix)) return
  const full = path.replace(/\/+$/, '') + '/'
  const windows = /^[a-z]:\//i.test(prefix)
  if (windows ? !full.toLowerCase().startsWith(prefix.toLowerCase()) : !full.startsWith(prefix)) return
  return full.slice(prefix.length).replace(/\/$/, '')
}

// The host's working folder and OSC 7 are used only to resolve paths. Only relative paths inside the worktree go to the file API.
export function relativePath(raw: string, { root, cwd }: Location) {
  const path = localPath(raw)
  if (!path || path.startsWith('//') || path.includes('\\')) return
  if (/^(?:[a-z]:)?\//i.test(path)) return root ? inside(root, path) : undefined
  const dir = cwd && root ? inside(root, localPath(cwd)) : ''
  if (dir === undefined) return
  const parts = dir ? dir.split('/') : []
  for (const part of path.split('/')) {
    if (part === '.') continue
    if (part === '..') {
      if (!dir || !parts.length) return
      parts.pop()
    } else parts.push(part)
  }
  return parts.join('/')
}

function targetPath(raw: string, text: string, location: Location) {
  if (!raw || raw.length > 4096 || raw.startsWith('~') || (/^[a-z]+:(?!\/\/)/i.test(raw) && !/^[a-z]:[\\/]/i.test(raw)))
    return
  const git = /^(?:diff --git |--- |\+\+\+ )/.test(text) && /^[ab]\//.test(raw)
  const path = relativePath(git ? raw.slice(2) : raw, git ? {} : location)
  if (!path || path.length > 4096 || !/^[\p{L}\p{N}\p{M}_.+@/ ()[\]-]+$/u.test(path)) return
  if (path.split('/').some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) return
  if (!/[\\/]/.test(raw) && (!/\.[\p{L}\p{N}]+$/u.test(raw) || raw.includes('@') || /^\d+(?:\.\d+)+$/.test(raw))) return
  return path
}

function coordinates(pos: RegExpExecArray | null, suffix: RegExpExecArray | null) {
  const line = Number(pos?.[1] ?? pos?.[3] ?? suffix?.[1])
  const column = Number(pos?.[2] ?? pos?.[4] ?? suffix?.[2])
  return { ...(line ? { line } : {}), ...(column ? { column } : {}) }
}

export function fileTargets(text: string, location: Location = {}) {
  const targets: { text: string; start: number; target: FileTarget }[] = []
  const tokens = /(?:^|[\s([{])(?:"([^"\r\n]+)"|'([^'\r\n]+)'|`([^`\r\n]+)`|([^\s()[\]{}"'`<>]+))/gu
  for (const m of text.matchAll(tokens)) {
    const quoted = m[1] ?? m[2] ?? m[3]
    const token = quoted ?? m[4]!.replace(/[,;:]$/, '')
    const start = m.index + m[0].length - (quoted === undefined ? m[4]!.length : token.length + 1)
    const pos = /(?::([1-9]\d{0,8})(?::([1-9]\d{0,8}))?|#L([1-9]\d{0,8})(?:C([1-9]\d{0,8}))?)$/.exec(token)
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 80)
    const suffix =
      quoted !== undefined
        ? /^(?:, line(?:no)? |: line | line: |:)([1-9]\d{0,8})(?:(?:, column |:)([1-9]\d{0,8}))?(?=$|[\s:,;)])/.exec(
            after,
          )
        : /^\(([1-9]\d{0,8})[,:]([1-9]\d{0,8})\)/.exec(after)
    const raw = token.slice(0, pos?.index ?? token.length)
    const path = targetPath(raw, text, location)
    if (!path) continue
    targets.push({ text: token, start, target: { path, ...coordinates(pos, suffix) } })
  }
  return targets
}

/** In xterm, Hangul takes two cells and a combining character one. Records the real cell for each UTF-16 offset. */
export function fileProvider(
  term: Terminal,
  activate: (event: MouseEvent, target: FileTarget) => void,
  location: () => Location = () => ({}),
): ILinkProvider {
  return {
    provideLinks(y, done) {
      const buffer = term.buffer.active
      let first = y - 1
      while (first > 0 && buffer.getLine(first)?.isWrapped && first > y - 17) first--
      if (buffer.getLine(first)?.isWrapped) return done(undefined)
      let text = ''
      const cells: { x: number; y: number }[] = []
      for (let row = first; row < first + 16; row++) {
        const line = buffer.getLine(row)
        if (!line) return done(undefined)
        const next = buffer.getLine(row + 1)
        const wraps = next?.isWrapped
        const cols = wraps && isWideGlyphWrapPadding(line, next, line.length) ? line.length - 1 : line.length
        for (let col = 0; col < cols; col++) {
          const cell = line.getCell(col)
          if (!cell || !cell.getWidth()) continue
          const chars = cell.getChars() || ' '
          for (let n = 0; n < chars.length; n++) cells.push({ x: col + 1, y: row + 1 })
          text += chars
        }
        if (!wraps) break
        if (row === first + 15) return done(undefined)
      }
      done(
        fileTargets(text.trimEnd(), location()).flatMap((match) => {
          const start = cells[match.start]!
          const end = cells[match.start + match.text.length - 1]!
          if (y < start.y || y > end.y) return []
          const width =
            buffer
              .getLine(end.y - 1)
              ?.getCell(end.x - 1)
              ?.getWidth() ?? 1
          return [
            {
              text: match.text,
              range: { start, end: { x: end.x + width - 1, y: end.y } },
              activate(event: MouseEvent) {
                activate(event, match.target)
              },
            },
          ]
        }),
      )
    },
  }
}
