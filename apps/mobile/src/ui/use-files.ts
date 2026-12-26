import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { files, RequestFailed, type Files } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { linesOf } from '../state/files'
import { langOf, paintAll, type Carry, type Span } from '../state/highlight'

/** The route for reading files in this worktree. Absent if the registration was removed. */
export function useFiles(hostId: string, worktreeId: string): Files | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? files(fetch, c, { hostId, worktreeId }) : undefined), [c, hostId, worktreeId])
}

/** Why a file request failed. */
export function fileProblem(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason === 'unreachable') return t('files.offline')
  return t('files.failed', { detail: e.detail ?? '' }).trim()
}

export type TextDoc = {
  state: 'loading' | 'ready' | 'binary' | 'failed'
  /** The lines exactly as in the file. Used for copying and chats. */
  lines: string[]
  /** The lines to draw. Tabs are expanded and colors applied. */
  shown: Span[][]
  /** The width of the longest line (in monospace characters). */
  units: number
  size: number
  /** Where the part not read yet begins. */
  next?: number
  more: boolean
  problem?: string
}
const EMPTY: TextDoc = { state: 'loading', lines: [], shown: [], units: 0, size: 0, more: false }
const TAB = '    '
/** The limit on how much to read ahead to find a line number. */
const SEEK_BYTES = 8 * 1024 * 1024
/** Hangul and Chinese characters are wider than monospace characters. */
const widthOf = (line: string) => {
  let n = 0
  for (let i = 0; i < line.length; i++) n += line.charCodeAt(i) > 0x2e7f ? 1.7 : 1
  return n
}

/** Reads a text file page by page. With until, keeps reading until that line appears. */
export function useTextFile(source: Files | undefined, path: string, until = 0) {
  const [doc, setDoc] = useState(EMPTY)
  const carry = useRef<Carry>(undefined)
  const busy = useRef(false)
  const read = useRef(0)
  const load = useCallback(
    (offset: number) => {
      if (!source || busy.current) return
      busy.current = true
      const lang = langOf(path)
      const run = async () => {
        for (let at: number | undefined = offset; at !== undefined;) {
          const page = await source.text(path, at)
          if (page.binary) return setDoc({ ...EMPTY, state: 'binary', size: page.size })
          const lines = linesOf(page.content)
          const shown = lines.map((l) => l.replaceAll('\t', TAB))
          const painted = lang ? paintAll(shown, lang, carry.current) : undefined
          carry.current = painted?.carry
          read.current += lines.length
          const { next } = page
          // If the target line has not appeared yet, keep reading.
          at = next !== undefined && read.current < until && next < SEEK_BYTES ? next : undefined
          const more = at !== undefined
          setDoc((d) => ({
            state: 'ready',
            lines: [...d.lines, ...lines],
            shown: [...d.shown, ...(painted?.painted ?? shown.map((text) => [{ text }]))],
            units: Math.max(d.units, ...shown.map(widthOf)),
            size: page.size,
            more,
            ...(next === undefined ? {} : { next }),
          }))
        }
      }
      run()
        .catch((e: unknown) => {
          const problem = fileProblem(e)
          setDoc((d) => ({ ...d, state: d.lines.length ? 'ready' : 'failed', more: false, problem }))
        })
        .finally(() => {
          busy.current = false
        })
    },
    [source, path, until],
  )
  useEffect(() => load(0), [load])
  return {
    doc,
    /** Reads the next page. If the first read failed, starts over from the beginning. */
    more: () => {
      if (busy.current || (doc.lines.length > 0 && doc.next === undefined)) return
      setDoc((d) => {
        const { problem: _problem, ...rest } = d
        return { ...rest, more: d.lines.length > 0, state: d.lines.length ? 'ready' : 'loading' }
      })
      load(doc.next ?? 0)
    },
  }
}
