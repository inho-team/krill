import { useSyncExternalStore } from 'react'

/** The confirmations before closing. Only those turned off are recorded, as false. */
export type ClosePrompt = 'pinned' | 'running'
const KEY = 'pitter.close.prompts.v1'
const listeners = new Set<() => void>()
/** Follows the choice for this session even on screens with storage blocked. */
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
    /* Follows the choice this time even if it cannot be saved. */
  }
  for (const l of listeners) l()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
export const useAsksBefore = (what: ClosePrompt): boolean => useSyncExternalStore(subscribe, () => asksBefore(what))
