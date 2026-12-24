import { useEffect, useRef, type RefObject } from 'react'
import { usePitter, type PitterState, type PitterStore } from '../api/store.js'

type Chat = { hostId: string; sessionId: string }
/** 알림이 가리키는 곳. seen은 그때의 목록으로, 다음 목록이 왔는지 아는 데 쓴다. */
type Want = { space: string; seen: unknown } | { chat: Chat; seen: unknown }

const PARAMS = ['space', 'chatHost', 'chat'] as const

/**
 * 알림을 누르면 그 공간이나 채팅을 연다. 앱이 꺼져 있었으면 주소(`/?space=<id>`, `/?chatHost=<기기>&chat=<세션>`)로,
 * 열려 있었으면 서비스 워커의 메시지로 온다.
 * 목록이 아직 오지 않았을 수 있어 다음 목록까지 기다리고, 거기에도 없으면(끝난 공간이나 채팅) 그만둔다.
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
