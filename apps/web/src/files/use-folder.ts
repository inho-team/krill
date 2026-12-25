import type { FolderListing } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Loaded } from './listing.js'

/** 폴더 하나를 읽고 옮겨 다닌다. 옮기지 못하면 보던 폴더가 남고 까닭만 보인다. */
export function useFolder(read: (path?: string) => Promise<FolderListing>) {
  const [state, setState] = useState<Loaded>({ loading: true })
  const turn = useRef(0)
  /** 마지막으로 가려던 곳과 지금 보는 곳. */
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
    // 화면을 바꿔 끼운 뒤에 온 답은 버린다.
    const turns = turn
    void Promise.resolve().then(() => go())
    return () => void turns.current++
  }, [go])
  return { ...state, go, reload, retry }
}
