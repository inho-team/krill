import type { KnowledgeSource } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { ApiFailure, type PitterClient } from '../api/client.js'

/**
 * Keeps a read value current. Notices have no content, so it rereads on every change.
 * Notices that arrive while reading are merged into one more read. Without key, does not read.
 */
export function useLive<T>(client: PitterClient, key: string | undefined, load: () => Promise<T>) {
  const [state, set] = useState<{ key: string; data?: T; error?: unknown }>()
  const latest = useRef(load)
  const reload = useRef(() => {})
  useEffect(() => {
    latest.current = load
  })
  useEffect(() => {
    if (key === undefined) return
    let live = true
    let busy = false
    let again = false
    const go = async () => {
      again = true
      if (busy) return
      busy = true
      while (live && again) {
        again = false
        try {
          const data = await latest.current()
          if (live) set({ key, data })
        } catch (error) {
          // Keeps the last read value even while disconnected.
          if (live) set((s) => (s?.key === key ? { ...s, error } : { key, error }))
        }
      }
      busy = false
    }
    reload.current = () => void go()
    void go()
    const offs = [
      client.onMessage((m) => {
        if (m.type === 'knowledge.changed') void go()
      }),
      client.onReconnect(() => void go()),
    ]
    return () => {
      live = false
      for (const off of offs) off()
    }
  }, [client, key])
  const now = state?.key === key ? state : undefined
  return { data: now?.data, error: now?.error, reload: () => reload.current() }
}

/** current: the version in use, old: an earlier version replaced by a new one, gone: a deleted source. */
export type FoundSource =
  { state: 'current' | 'old'; source: KnowledgeSource } | { state: 'gone' | 'failed' | 'loading'; source?: undefined }

/** Finds the source an answer points to. The list has only new versions, so earlier versions and deleted sources are asked for separately. */
export function useSourceLookup(
  client: PitterClient,
  topicId: string | undefined,
  sources: KnowledgeSource[] | undefined,
  wanted: string[],
): (id: string) => FoundSource {
  const [old, setOld] = useState<Record<string, FoundSource>>({})
  const missing = sources ? [...new Set(wanted)].filter((id) => !old[id] && !sources.some((s) => s.id === id)) : []
  const ask = missing.join(' ')
  useEffect(() => {
    if (!topicId || !ask) return
    let live = true
    for (const id of ask.split(' '))
      client.knowledge
        .source(topicId, id)
        .then(
          (source): FoundSource => ({ state: 'old', source }),
          (e: unknown): FoundSource => ({
            state: e instanceof ApiFailure && e.error.code === 'not_found' ? 'gone' : 'failed',
          }),
        )
        .then((found) => {
          if (live) setOld((o) => ({ ...o, [id]: found }))
        })
    return () => {
      live = false
    }
  }, [client, topicId, ask])
  return (id) => {
    const source = sources?.find((s) => s.id === id)
    return source ? { state: 'current', source } : (old[id] ?? { state: 'loading' })
  }
}
