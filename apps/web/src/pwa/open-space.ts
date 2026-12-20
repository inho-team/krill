import type { BrowserSpaceView } from '@krill/protocol'
import { useEffect, useRef, type RefObject } from 'react'
import { useKrill, type KrillStore } from '../api/store.js'

const PARAM = 'space'

/**
 * 공간 알림을 누르면 그 공간을 연다. 앱이 꺼져 있었으면 `/?space=<id>`로, 열려 있었으면 서비스 워커의 메시지로 온다.
 * 목록이 아직 오지 않았을 수 있어 다음 목록까지 기다리고, 거기에도 없으면(끝난 공간) 그만둔다.
 */
export function useOpenSpace(store: KrillStore, onOpened: () => void): void {
  const spaces = useKrill(store, (s) => s.browserSpaces)
  const want = useRef<{ id: string; seen: BrowserSpaceView[] } | undefined>(undefined)
  const opened = useRef(onOpened)
  useEffect(() => {
    opened.current = onOpened
  })

  useEffect(() => {
    const look = (id: string) => {
      want.current = { id, seen: store.get().browserSpaces }
      open(store, want, opened)
    }
    const url = new URL(location.href)
    const asked = url.searchParams.get(PARAM)
    if (asked !== null) {
      url.searchParams.delete(PARAM)
      history.replaceState(history.state, '', url)
      look(asked)
    }
    const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined
    const onMessage = ({ data }: MessageEvent) => {
      const m = data as { type?: unknown; space?: unknown } | null
      if (m?.type === 'open-space' && typeof m.space === 'string') look(m.space)
    }
    sw?.addEventListener('message', onMessage)
    return () => sw?.removeEventListener('message', onMessage)
  }, [store])

  useEffect(() => open(store, want, opened), [store, spaces])
}

function open(
  store: KrillStore,
  want: RefObject<{ id: string; seen: BrowserSpaceView[] } | undefined>,
  opened: RefObject<() => void>,
): void {
  const { browserSpaces } = store.get()
  const w = want.current
  if (!w) return
  const found = browserSpaces.some((s) => s.id === w.id)
  if (!found && browserSpaces === w.seen) return
  want.current = undefined
  if (!found) return
  store.openSpace(w.id)
  opened.current()
}
