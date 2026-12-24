import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { files, RequestFailed, type Files } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { linesOf } from '../state/files'
import { langOf, paintAll, type Carry, type Span } from '../state/highlight'

/** 이 워크트리의 파일을 읽는 길. 등록이 풀리면 없다. */
export function useFiles(hostId: string, worktreeId: string): Files | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? files(fetch, c, { hostId, worktreeId }) : undefined), [c, hostId, worktreeId])
}

/** 파일 요청이 실패한 까닭. */
export function fileProblem(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason === 'unreachable') return t('files.offline')
  return t('files.failed', { detail: e.detail ?? '' }).trim()
}

export type TextDoc = {
  state: 'loading' | 'ready' | 'binary' | 'failed'
  /** 파일에 적힌 그대로의 줄. 복사와 대화에 쓴다. */
  lines: string[]
  /** 화면에 그릴 줄. 탭을 펴고 색을 입혔다. */
  shown: Span[][]
  /** 가장 긴 줄의 너비(고정폭 글자 수). */
  units: number
  size: number
  /** 아직 읽지 않은 곳의 시작. */
  next?: number
  more: boolean
  problem?: string
}
const EMPTY: TextDoc = { state: 'loading', lines: [], shown: [], units: 0, size: 0, more: false }
const TAB = '    '
/** 줄 번호를 찾아 미리 읽는 양의 상한. */
const SEEK_BYTES = 8 * 1024 * 1024
/** 한글과 한자는 고정폭 글자보다 넓다. */
const widthOf = (line: string) => {
  let n = 0
  for (let i = 0; i < line.length; i++) n += line.charCodeAt(i) > 0x2e7f ? 1.7 : 1
  return n
}

/** 글 파일을 쪽으로 읽는다. until을 주면 그 줄이 나올 때까지 이어 읽는다. */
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
          // 찾는 줄이 아직 안 나왔으면 이어 읽는다.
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
    /** 다음 쪽을 읽는다. 처음부터 실패했으면 처음부터 다시 읽는다. */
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
