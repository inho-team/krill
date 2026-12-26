import { emptyChannels, type ChannelAction, type ChannelSnapshot } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PitterStore } from '../api/store.js'

/** Data and drafts shared by all channel tabs. */
export function useRooms(store: PitterStore) {
  const { client } = store
  const [data, setData] = useState(emptyChannels)
  const [loaded, setLoaded] = useState(false)
  const revision = useRef(-1)
  const [error, setError] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [dialog, edit] = useState<{ room?: string; person?: string }>()
  const accept = useCallback(
    (next: ChannelSnapshot) => {
      if (next.revision < revision.current) return
      revision.current = next.revision
      store.syncRooms(next.rooms)
      setData(next)
      setLoaded(true)
    },
    [store],
  )
  useEffect(() => {
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const next = await client.channels.list(revision.current)
        if (disposed) return
        if (next) accept(next)
        setError(false)
      } catch {
        if (!disposed) setError(true)
      }
      if (!disposed) timer = setTimeout(() => void refresh(), document.hidden ? 8000 : 1600)
    }
    void refresh()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [client, accept])
  const act = async (action: ChannelAction) => {
    const snapshot = await client.channels.act(action)
    accept(snapshot)
    return snapshot
  }
  return { data, loaded, act, error, drafts, setDrafts, dialog, edit }
}

/** The room and thread one tab shows. */
export function roomAt(
  shared: ReturnType<typeof useRooms>,
  roomId?: string,
  thread?: string,
  reply: (thread: string | undefined) => void = () => {},
) {
  const { data, loaded, act, error, drafts, setDrafts, dialog, edit } = shared
  const room = data.rooms.find((r) => r.id === roomId)
  const dmId = roomId?.startsWith('dm:') ? roomId.slice(3) : undefined
  const key = JSON.stringify([roomId, thread])
  const draft = drafts[key] ?? ''
  const write = (text: string) => setDrafts((prev) => ({ ...prev, [key]: text }))
  return { data, loaded, roomId, room, dmId, act, thread, reply, error, draft, write, dialog, edit }
}
export type Rooms = ReturnType<typeof roomAt>
