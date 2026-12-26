import { useEffect, useRef, type RefObject } from 'react'
import { usePitter, type PitterState, type PitterStore } from '../api/store.js'

type Chat = { hostId: string; sessionId: string }
/** Where the notification points. seen is the list at that time, used to tell whether the next list has arrived. */
type Want = { space: string; seen: unknown } | { chat: Chat; seen: unknown }

const PARAMS = ['space', 'chatHost', 'chat'] as const

/**
 * Pressing a notification opens its space or chat. If the app was closed it arrives in the address (`/?space=<id>`, `/?chatHost=<device>&chat=<session>`);
 * if open, as a message from the service worker.
 * The list may not have arrived yet, so waits for the next one, and gives up if it is not there either (a finished space or chat).
 */
export function useOpenSpace(store: PitterStore, onOpened: () => void): void {
  const spaces = usePitter(store, (s) => s.browserSpaces)
  const agents = usePitter(store, (s) => s.agents)
  const want = useRef<Want | undefined>(undefined)
  const opened = useRef(onOpened)
  useEffect(() => {
    opened.current = onOpened
  })

  useEffect(() => {
    const look = (to: { space: string } | { chat: Chat }) => {
      const seen = 'space' in to ? store.get().browserSpaces : listOf(store.get(), to.chat)
      want.current = { ...to, seen }
      open(store, want, opened)
    }
    const url = new URL(location.href)
    const [space, hostId, sessionId] = PARAMS.map((p) => url.searchParams.get(p))
    if (space || hostId || sessionId) {
      for (const p of PARAMS) url.searchParams.delete(p)
      history.replaceState(history.state, '', url)
    }
    if (space) look({ space })
    else if (hostId && sessionId) look({ chat: { hostId, sessionId } })
    const sw = navigator.serviceWorker as ServiceWorkerContainer | undefined
    const onMessage = ({ data }: MessageEvent) => {
      const m = data as { type?: unknown; space?: unknown; chat?: Partial<Record<keyof Chat, unknown>> } | null
      if (m?.type === 'open-space' && typeof m.space === 'string') look({ space: m.space })
      const { hostId: h, sessionId: s } = m?.chat ?? {}
      if (m?.type === 'open-chat' && typeof h === 'string' && typeof s === 'string')
        look({ chat: { hostId: h, sessionId: s } })
    }
    sw?.addEventListener('message', onMessage)
    return () => sw?.removeEventListener('message', onMessage)
  }, [store])

  useEffect(() => open(store, want, opened), [store, spaces, agents])
}

const listOf = (s: PitterState, chat: Chat) => s.agents[chat.hostId]

function open(store: PitterStore, want: RefObject<Want | undefined>, opened: RefObject<() => void>): void {
  const w = want.current
  if (!w) return
  const s = store.get()
  const found =
    'space' in w
      ? s.browserSpaces.some((x) => x.id === w.space)
      : listOf(s, w.chat)?.some((x) => x.sessionId === w.chat.sessionId)
  if (!found && ('space' in w ? s.browserSpaces : listOf(s, w.chat)) === w.seen) return
  want.current = undefined
  if (!found) return
  if ('space' in w) store.openSpace(w.space)
  else store.attachAgent(w.chat.hostId, w.chat.sessionId)
  opened.current()
}
