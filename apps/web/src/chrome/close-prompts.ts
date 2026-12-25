import { useSyncExternalStore } from 'react'

/** 닫기 전에 묻는 것들. 묻지 않기로 한 것만 false로 적는다. */
export type ClosePrompt = 'pinned' | 'running'
const KEY = 'pitter.close.prompts.v1'
const listeners = new Set<() => void>()
/** 저장소가 막힌 화면에서도 이번 동안은 고른 대로 한다. */
const chosen: Partial<Record<ClosePrompt, boolean>> = {}

const saved = (): Partial<Record<ClosePrompt, unknown>> => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<ClosePrompt, unknown>> | null) ?? {}
  } catch {
    return {}
  }
}
export const asksBefore = (what: ClosePrompt): boolean => chosen[what] ?? saved()[what] !== false

export function setAsksBefore(what: ClosePrompt, ask: boolean): void {
  chosen[what] = ask
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...saved(), [what]: ask }))
  } catch {
    /* 저장하지 못해도 이번에는 고른 대로 한다. */
  }
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
export const useAsksBefore = (what: ClosePrompt): boolean => useSyncExternalStore(subscribe, () => asksBefore(what))
