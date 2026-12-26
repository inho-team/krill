import {
  KNOWLEDGE_WINDOW,
  knowledgeFirstWindow,
  trimKnowledgePiece,
  type KnowledgePiece,
  type KnowledgeRange,
  type KnowledgeSource,
} from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { knowledgeProblem } from '../state/knowledge'
import { useKnowledgeApi } from './use-knowledge'

type Loaded = { pieces: KnowledgePiece[]; end: number; total: number }
const EMPTY: KnowledgePiece[] = []

/** Reads around the target spot, and reads more on tap. */
export function useSourceText({ id, topicId }: KnowledgeSource, spot: KnowledgeRange | undefined) {
  const api = useKnowledgeApi()
  const connected = useConnection().phase.kind === 'connected'
  const [state, set] = useState<Loaded>()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const reading = useRef(false)
  const run = async (work: () => Promise<void>) => {
    if (reading.current) return
    reading.current = true
    setBusy(true)
    setProblem('')
    try {
      await work()
    } catch (e) {
      setProblem(knowledgeProblem(t, e))
    } finally {
      reading.current = false
      setBusy(false)
    }
  }
  const first = async () => {
    if (!api) return
    const { start, end } = knowledgeFirstWindow(spot)
    const read = await api.text(topicId, id, start, end)
    const piece = trimKnowledgePiece(read, spot ?? { start, end: start }, { head: true, tail: true })
    set({ pieces: [piece], end: piece.start + piece.text.length, total: read.total })
  }
  // On opening the screen and on reconnecting, read if it has not been read yet.
  const start = useRef(() => {})
  useEffect(() => {
    start.current = () => {
      if (!state) void run(first)
    }
  })
  useEffect(() => {
    if (api && connected) start.current()
  }, [api, connected])

  const top = state?.pieces[0]?.start ?? 0
  const before = async () => {
    if (!api || !state) return
    const read = await api.text(topicId, id, Math.max(0, top - KNOWLEDGE_WINDOW), top)
    const piece = trimKnowledgePiece(read, { start: top, end: top }, { head: true, tail: false })
    // If a paragraph is longer than the window, the place to trim the beginning may be at its end. In that case, show everything that was read.
    set({ ...state, pieces: [piece.text ? piece : { start: read.start, text: read.text }, ...state.pieces] })
  }
  const after = async () => {
    if (!api || !state) return
    const { end } = state
    const read = await api.text(topicId, id, end, end + KNOWLEDGE_WINDOW)
    const piece = trimKnowledgePiece(read, { start: end, end }, { head: false, tail: true })
    const kept = piece.text ? piece : { start: end, text: read.text }
    set({ pieces: [...state.pieces, kept], end: end + kept.text.length, total: read.total })
  }
  return {
    pieces: state?.pieces ?? EMPTY,
    loaded: !!state,
    before: top > 0,
    after: !!state && state.end < state.total,
    busy,
    problem,
    readBefore: () => void run(before),
    readAfter: () => void run(after),
    retry: () => void run(first),
  }
}
