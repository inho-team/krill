import type { KnowledgeSource } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { KnowledgeClient } from '../api/knowledge.js'
import { firstWindow, trimPiece, WINDOW, type Piece } from './source-text.js'
import type { OpenSource } from './SourcePane.js'
import { useAction } from './text.js'

type Loaded = { pieces: Piece[]; end: number; total: number; nonce: number }

/** Reads around a position, and more when pressed. loaded is the nonce of the position now shown. */
export function useSourceText(client: KnowledgeClient, source: KnowledgeSource, { nonce, spot }: OpenSource) {
  const { id, topicId } = source
  const [state, set] = useState<Loaded>()
  const { busy, error, run } = useAction()
  /** How many times the position changed. Discards further reading from an earlier position. */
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
    // Pressing the same position again changes only nonce. run is created on every render.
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
        // If a paragraph is longer than the window, the trim point for the start may be at the end. Then everything read is shown.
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
