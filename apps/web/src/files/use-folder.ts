import type { FolderListing } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Loaded } from './listing.js'

/** Reads one folder and navigates. If moving fails, the current folder stays and only the reason is shown. */
export function useFolder(read: (path?: string) => Promise<FolderListing>) {
  const [state, setState] = useState<Loaded>({ loading: true })
  const turn = useRef(0)
  /** The last requested place and the one being viewed. */
  const wanted = useRef<string>(undefined)
  const shown = useRef<string>(undefined)
  const go = useCallback(
    async (path?: string) => {
      const mine = ++turn.current
      wanted.current = path
      setState((s) => ({ ...s, loading: true }))
      try {
        const listing = await read(path)
        if (mine !== turn.current) return
        shown.current = listing.path
        setState({ listing, loading: false })
      } catch (error) {
        if (mine === turn.current) setState((s) => ({ ...s, error, loading: false }))
      }
    },
    [read],
  )
  const reload = useCallback(() => go(shown.current), [go])
  const retry = useCallback(() => go(wanted.current), [go])
  useEffect(() => {
    // Discards answers that arrive after the screen was replaced.
    const turns = turn
    void Promise.resolve().then(() => go())
    return () => void turns.current++
  }, [go])
  return { ...state, go, reload, retry }
}
