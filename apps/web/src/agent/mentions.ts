import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'

export type MentionSource = { worktreeId?: string; files?: Pick<PitterClient['files'], 'find' | 'list'> }
export type Mention = { kind: 'file'; name: string; description: string; unavailableReason?: never }

export function mentionTrigger(text: string, caret: number) {
  const m =
    /(?:^|[\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー，。！？、：；（）【】《》「」『』“”‘’…—])@(\S*)$/u.exec(
      text.slice(0, caret),
    )
  if (!m) return
  const query = m[1]!
  return { query, caret, start: caret - query.length - 1 }
}

export function completeMention(text: string, { start, caret }: { start: number; caret: number }, path: string) {
  const quote = !path.includes('"') ? '"' : !path.includes("'") ? "'" : '"'
  const value = /[\s@]/.test(path) || /^["']/.test(path) ? quote + path.replaceAll(quote, '\\' + quote) + quote : path
  const lead = start && !/\s/.test(text[start - 1]!) ? ' ' : ''
  const head = text.slice(0, start) + lead + '@' + value + ' '
  return { text: head + text.slice(caret).replace(/^ /, ''), caret: head.length }
}

export function mentionOptions(paths: string[], query: string) {
  const options = new Map<string, Mention>()
  const add = (path: string) => {
    const parts = path.replace(/\/$/, '').split('/')
    const name = parts.pop()! + (path.endsWith('/') ? '/' : '')
    options.set(path, { kind: 'file', name, description: path })
  }
  for (const path of paths) {
    if (
      /[\r\n\\]/.test(path) ||
      /^[a-z]:/i.test(path) ||
      path
        .replace(/\/$/, '')
        .split('/')
        .some((s) => !s || s === '.' || s === '..' || s.toLowerCase() === '.git')
    )
      continue
    add(path)
    if (query) {
      let i = path.indexOf('/')
      while (i >= 0) {
        const dir = path.slice(0, i + 1)
        if (dir.toLowerCase().includes(query.toLowerCase())) add(dir)
        i = path.indexOf('/', i + 1)
      }
    }
    if (options.size >= 20) break
  }
  return [...options.values()].slice(0, 20)
}

export function useMentions(
  { files, worktreeId }: MentionSource,
  hostId: string | undefined,
  query: string | undefined,
) {
  const scope = JSON.stringify([hostId, worktreeId, query])
  const [result, setResult] = useState<{ scope: string; items: Mention[]; failed?: boolean }>()
  useEffect(() => {
    if (query === undefined || !files || !hostId || !worktreeId) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const paths = query
          ? (await files.find(hostId, worktreeId, query, controller.signal)).files.map((f) => f.path)
          : (await files.list(hostId, worktreeId, '')).filter((f) => !f.link).map((f) => f.name + (f.dir ? '/' : ''))
        if (!controller.signal.aborted) setResult({ scope, items: mentionOptions(paths, query) })
      } catch {
        if (!controller.signal.aborted) setResult({ scope, items: [], failed: true })
      }
    }, 80)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [scope, hostId, worktreeId, files, query])
  return result?.scope === scope ? result : undefined
}
