import type { KnowledgeSource } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { ApiFailure, type PitterClient } from '../api/client.js'

/**
 * 읽은 값을 지금 상태로 유지한다. 알림에는 내용이 없으므로 바뀔 때마다 다시 읽는다.
 * 읽는 동안 온 알림은 모아서 한 번만 더 읽는다. key가 없으면 읽지 않는다.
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
          // 끊긴 동안에도 마지막으로 읽은 것은 남긴다.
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

/** current: 지금 쓰는 판, old: 새 판이 나온 앞 판, gone: 지운 자료. */
export type FoundSource =
  { state: 'current' | 'old'; source: KnowledgeSource } | { state: 'gone' | 'failed' | 'loading'; source?: undefined }

/** 답이 가리키는 자료를 찾는다. 목록에는 새 판만 있어 앞 판과 지운 자료는 따로 묻는다. */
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
