import type { WhoAmI } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterStore } from './store.js'

export type Boot =
  { kind: 'loading' } | { kind: 'pair' } | { kind: 'offline' } | { kind: 'ready'; store: PitterStore; who: WhoAmI }

// Each attempt owns its client, even if a StrictMode cleanup or unmount precedes its result.
export function useBoot(load: (paired?: WhoAmI) => Promise<Boot>) {
  const [state, setState] = useState<Boot>({ kind: 'loading' })
  const [attempt, setAttempt] = useState<{ paired?: WhoAmI }>({})
  useEffect(() => {
    let stale = false
    let store: PitterStore | undefined
    void load(attempt.paired).then(
      (next) => {
        store = next.kind === 'ready' ? next.store : undefined
        if (stale) return store?.client.dispose?.()
        setState(next)
      },
      () => {
        if (!stale) setState({ kind: 'pair' })
      },
    )
    return () => {
      stale = true
      store?.client.dispose?.()
    }
  }, [attempt, load])
  const retry = () => {
    setState({ kind: 'loading' })
    setAttempt({})
  }
  return { state, retry, paired: (who: WhoAmI) => setAttempt({ paired: who }) }
}
