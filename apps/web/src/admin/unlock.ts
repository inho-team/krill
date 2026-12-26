import { CUT_HEADER, UNLOCK_HEADER, UNLOCK_MS } from '@pitter/protocol'
import { useSyncExternalStore } from 'react'
import { ApiFailure } from '../api/client.js'

const KEY = 'pitter.unlock'

/** unlock: asks for the lock to be released. cut: whether it is fine for this request to drop the connection. */
export type Question = 'unlock' | 'cut'

/** Remote admin lock. Holds the unlock token and merges overlapping prompts into one dialog. */
export type UnlockGate = {
  token(): string | undefined
  save(token: string): void
  clear(): void
  /** Shows the dialog and waits for the answer. If the same prompt is already open, shares its answer. */
  ask(q: Question): Promise<boolean>
  question(): Question | undefined
  answer(ok: boolean): void
  subscribe(cb: () => void): () => void
}

export function createUnlockGate(storage: Storage): UnlockGate {
  const waiting = new Map<Question, { answer: Promise<boolean>; resolve(ok: boolean): void }>()
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach((l) => l())
  const question = () => waiting.keys().next().value
  const clear = () => storage.removeItem(KEY)
  return {
    // Kept in session storage so it survives iOS reloading the home screen app. Time is measured only with this device's clock.
    token: () => {
      const raw = storage.getItem(KEY)
      if (!raw) return undefined
      const { token, until } = JSON.parse(raw) as { token: string; until: number }
      return until > Date.now() ? token : undefined
    },
    save: (token) => storage.setItem(KEY, JSON.stringify({ token, until: Date.now() + UNLOCK_MS })),
    clear,
    ask: (q) => {
      const same = waiting.get(q)
      if (same) return same.answer
      let resolve: (ok: boolean) => void = () => {}
      const answer = new Promise<boolean>((r) => (resolve = r))
      waiting.set(q, { answer, resolve })
      changed()
      return answer
    },
    question,
    answer: (ok) => {
      const q = question()
      if (!q) return
      const w = waiting.get(q)!
      waiting.delete(q)
      w.resolve(ok)
      changed()
    },
    subscribe: (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
  }
}

export const useQuestion = (gate: UnlockGate) => useSyncExternalStore(gate.subscribe, gate.question)

/** The error that ends a request when the user cancels the unlock dialog or the disconnect confirmation. */
const declined = new WeakSet<object>()
/** The user cancelled it themselves. Not shown as an error. */
export const isDeclined = (e: unknown) => typeof e === 'object' && e !== null && declined.has(e)
/** Rejected because the unlocked period has passed. */
export const isLocked = (e: unknown) => e instanceof ApiFailure && e.error.code === 'locked'

/** Unlocks for locked requests, confirms requests that drop the connection, then sends them again. Each prompt is asked only once. */
export async function sendAdmin<T>(
  gate: UnlockGate,
  send: (headers: Record<string, string>) => Promise<T>,
  opts: { quiet?: boolean } = {},
): Promise<T> {
  const asked = new Set<Question>()
  for (;;) {
    const token = gate.token()
    try {
      return await send({
        ...(token ? { [UNLOCK_HEADER]: token } : {}),
        ...(asked.has('cut') ? { [CUT_HEADER]: '1' } : {}),
      })
    } catch (e) {
      const code = e instanceof ApiFailure ? e.error.code : undefined
      const q: Question | undefined = code === 'locked' ? 'unlock' : code === 'would_disconnect' ? 'cut' : undefined
      // Does not discard a new token that an overlapping request obtained in the meantime.
      if (q === 'unlock' && gate.token() === token) gate.clear()
      if (!q || opts.quiet || asked.has(q)) throw e
      if (q === 'cut' || !gate.token())
        if (!(await gate.ask(q))) {
          declined.add(e as object)
          throw e
        }
      asked.add(q)
    }
  }
}
