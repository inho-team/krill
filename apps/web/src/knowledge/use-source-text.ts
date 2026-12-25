import type { KnowledgeSource } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { KnowledgeClient } from '../api/knowledge.js'
import { firstWindow, trimPiece, WINDOW, type Piece } from './source-text.js'
import type { OpenSource } from './SourcePane.js'
import { useAction } from './text.js'

type Loaded = { pieces: Piece[]; end: number; total: number; nonce: number }

/** 자리의 앞뒤를 읽고, 누르면 더 읽는다. loaded는 지금 보이는 자리의 nonce다. */
export function useSourceText(client: KnowledgeClient, source: KnowledgeSource, { nonce, spot }: OpenSource) {
  const { id, topicId } = source
  const [state, set] = useState<Loaded>()
  const { busy, error, run } = useAction()
  /** 자리가 바뀐 횟수. 앞의 자리에서 더 읽던 것을 버린다. */
  const turn = useRef(0)
  useEffect(() => {
    let live = true
    turn.current++
    const { start, end } = firstWindow(spot)
    void run(async () => {
      const read = await client.text(topicId, id, start, end)
      if (!live) return
      const keep = spot ?? { start, end: start }
      const piece = trimPiece(read, keep, { head: true, tail: true })
      set({ pieces: [piece], end: piece.start + piece.text.length, total: read.total, nonce })
    })
    return () => {
      live = false
    }
    // 같은 자리를 다시 누르면 nonce만 바뀐다. run은 그릴 때마다 새로 생긴다.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [client, topicId, id, nonce])

  const first = state?.pieces[0]?.start ?? 0
  const more = (side: 'before' | 'after') => {
    if (!state || busy) return
    const mine = turn.current
    void run(async () => {
      if (side === 'before') {
        const read = await client.text(topicId, id, Math.max(0, first - WINDOW), first)
        if (turn.current !== mine) return
        const piece = trimPiece(read, { start: first, end: first }, { head: true, tail: false })
        // 문단이 창보다 길면 앞을 다듬을 곳이 끝에 있을 수 있다. 그때는 읽은 것을 모두 보인다.
        set({ ...state, pieces: [piece.text ? piece : { start: read.start, text: read.text }, ...state.pieces] })
      } else {
        const { end } = state
        const read = await client.text(topicId, id, end, end + WINDOW)
        if (turn.current !== mine) return
        const piece = trimPiece(read, { start: end, end }, { head: false, tail: true })
        const kept = piece.text ? piece : { start: end, text: read.text }
        set({ ...state, pieces: [...state.pieces, kept], end: end + kept.text.length, total: read.total })
      }
    })
  }
  return {
    pieces: state?.pieces ?? EMPTY,
    before: first > 0,
    after: !!state && state.end < state.total,
    loaded: state?.nonce,
    busy,
    error,
    more,
  }
}
const EMPTY: Piece[] = []
