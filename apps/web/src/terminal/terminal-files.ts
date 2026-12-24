import type { ILinkProvider, Terminal } from '@xterm/xterm'
import { worktreeOf, type PitterStore } from '../api/store.js'
import { linkClick } from './terminal-links.js'

type Target = { path: string; line?: number }

/** 출력에 적힌 경로는 셸 명령으로 해석하지 않고 워크트리 기준으로만 찾는다. */
export function fileTargets(text: string) {
  const targets: { text: string; start: number; target: Target }[] = []
  for (const m of text.matchAll(/(?:^|[\s([{"'`])([^\s()[\]{}"'`<>]+)/gu)) {
    const token = m[1]!.replace(/[,;:]$/, '')
    const pos = /(:[1-9]\d{0,8}(?::[1-9]\d{0,8})?|#L[1-9]\d{0,8})$/.exec(token)
    const raw = token.slice(0, pos?.index ?? token.length)
    const path = raw.replaceAll('\\', '/').replace(/^\.\//, '')
    if (!path || path.length > 1024 || !/^[\p{L}\p{N}\p{M}_.+@/-]+$/u.test(path)) continue
    const parts = path.split('/')
    if (parts.some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) continue
    if (parts.length === 1 && (!/\.[\p{L}\p{N}]+$/u.test(path) || path.includes('@') || /^\d+(?:\.\d+)+$/.test(path)))
      continue
    const line = pos ? Number(pos[0].replace(/^(:|#L)/, '').split(':')[0]) : undefined
    targets.push({
      text: token,
      start: m.index + m[0].length - m[1]!.length,
      target: { path, ...(line ? { line } : {}) },
    })
  }
  return targets
}

/** xterm의 한글은 두 칸이고 결합 문자는 한 칸이다. UTF-16 오프셋마다 실제 칸을 기록한다. */
export function fileProvider(term: Terminal, open: (target: Target) => void): ILinkProvider {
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
        const wraps = buffer.getLine(row + 1)?.isWrapped
        for (let col = 0; col < line.length; col++) {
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
        fileTargets(text.trimEnd()).flatMap((match) => {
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
) {
  let revision = 0
  const ref = () => worktreeOf(store.get(), hostId, terminalId)?.worktreeId ?? fallback
  const provider = term.registerLinkProvider(
    fileProvider(term, async ({ path, line }) => {
      const id = ++revision
      const worktreeId = ref()
      const tab = store.get().activeTabId
      if (!worktreeId || worktreeId.startsWith('krill:')) return
      const slash = path.lastIndexOf('/')
      try {
        const entries = await store.client.files.list(hostId, worktreeId, slash < 0 ? '' : path.slice(0, slash))
        if (id !== revision || ref() !== worktreeId || tab !== store.get().activeTabId) return
        if (entries.some((f) => !f.dir && !f.link && f.name === path.slice(slash + 1)))
          store.openFile({ hostId, worktreeId }, path, undefined, line)
      } catch {
        // 출력의 경로가 지워졌거나 현재 워크트리에서 찾을 수 없다.
      }
    }),
  )
  return () => {
    revision++
    provider.dispose()
  }
}
