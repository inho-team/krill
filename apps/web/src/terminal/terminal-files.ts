import type { ILinkProvider, Terminal } from '@xterm/xterm'
import { worktreeOf, type PitterStore } from '../api/store.js'
import { isWideGlyphWrapPadding } from './session-context.js'
import { linkClick } from './terminal-links.js'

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

// 호스트의 작업 폴더와 OSC 7은 경로 해석에만 사용한다. 파일 API에는 워크트리 안의 상대 경로만 보낸다.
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
    if (
      !raw ||
      raw.length > 4096 ||
      raw.startsWith('~') ||
      (/^[a-z]+:(?!\/\/)/i.test(raw) && !/^[a-z]:[\\/]/i.test(raw))
    )
      continue
    const git = /^(?:diff --git |--- |\+\+\+ )/.test(text) && /^[ab]\//.test(raw)
    const path = relativePath(git ? raw.slice(2) : raw, git ? {} : location)
    if (!path || path.length > 4096 || !/^[\p{L}\p{N}\p{M}_.+@/ ()[\]-]+$/u.test(path)) continue
    if (path.split('/').some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) continue
    if (!/[\\/]/.test(raw) && (!/\.[\p{L}\p{N}]+$/u.test(raw) || raw.includes('@') || /^\d+(?:\.\d+)+$/.test(raw)))
      continue
    const line = Number(pos?.[1] ?? pos?.[3] ?? suffix?.[1])
    const column = Number(pos?.[2] ?? pos?.[4] ?? suffix?.[2])
    targets.push({ text: token, start, target: { path, ...(line ? { line } : {}), ...(column ? { column } : {}) } })
  }
  return targets
}

/** xterm의 한글은 두 칸이고 결합 문자는 한 칸이다. UTF-16 오프셋마다 실제 칸을 기록한다. */
export function fileProvider(
  term: Terminal,
  open: (target: FileTarget) => void,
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
                if (linkClick(event)) {
                  event.preventDefault()
                  open(match.target)
                }
              },
            },
          ]
        }),
      )
    },
  }
}

export function registerFileLinks(
  term: Terminal,
  store: PitterStore,
  hostId: string,
  terminalId: string,
  fallback?: string,
  cwd?: () => string | undefined,
) {
  let revision = 0
  const ref = () => worktreeOf(store.get(), hostId, terminalId)?.worktreeId ?? fallback
  const provider = term.registerLinkProvider(
    fileProvider(
      term,
      async ({ path, line, column }) => {
        const id = ++revision
        const worktreeId = ref()
        const tab = store.get().activeTabId
        if (!worktreeId || worktreeId.startsWith('krill:')) return
        const slash = path.lastIndexOf('/')
        try {
          const entries = await store.client.files.list(hostId, worktreeId, slash < 0 ? '' : path.slice(0, slash))
          if (id !== revision || ref() !== worktreeId || tab !== store.get().activeTabId) return
          if (entries.some((f) => !f.dir && !f.link && f.name === path.slice(slash + 1)))
            store.openFile({ hostId, worktreeId }, path, undefined, line, column)
        } catch {
          // 출력의 경로가 지워졌거나 현재 워크트리에서 찾을 수 없다.
        }
      },
      () => {
        const id = ref()
        const root = store
          .get()
          .trees[hostId]?.flatMap((r) => r.worktrees)
          .find((w) => w.id === id)?.rootPath
        return { root, cwd: cwd?.() }
      },
    ),
  )
  return () => {
    revision++
    provider.dispose()
  }
}
