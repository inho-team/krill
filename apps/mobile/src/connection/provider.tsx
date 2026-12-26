import Constants from 'expo-constants'
import type { PendingAsk } from '@pitter/protocol'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { AppState } from 'react-native'
import { drafts } from '../state/device-drafts'
import { applyMessage, applyTree, BadMessage, EMPTY, type Lists } from '../state/lists'
import { Live, type Talk } from '../state/live'
import { Rooms, type RoomsState } from '../state/rooms'
import { uploads } from '../state/uploads'
import type { SessionRef } from '../state/views'
import { channelAct, channelSkills, channels, check, claim, tree, unpair, type Credentials } from './api'
import { deviceVault } from './device-vault'
import { ServerLink, type Phase, type Socket } from './link'
import type { PairTarget } from './pair-link'

type Session =
  | { kind: 'loading' }
  /** revoked: disconnected because the computer removed this phone's registration. */
  | { kind: 'unpaired'; revoked: boolean }
  | { kind: 'paired'; credentials: Credentials }

export type Connection = {
  session: Session
  phase: Phase
  lists: Lists
  /** The last time the lists were correct. */
  seenAt?: number
  /** The type of the message that could not be read. */
  problem?: string
  pair(target: PairTarget, name: string): Promise<void>
  /** Removes this phone's registration. false if the server was out of reach and it was deleted only on the phone. */
  leave(): Promise<boolean>
  retry(): void
  /** Reads one computer's repository list again now. */
  /** Reads the repository list again. Finishes when the read is done, even if it failed. */
  reload(hostId: string): Promise<void>
  /** Chat subscriptions and requests. The same one is used even when the connection changes. */
  live: Live
  /** Channels. New data arrives only while connected. */
  rooms: Rooms
}

const Context = createContext<Connection | undefined>(undefined)

export function useConnection(): Connection {
  const c = useContext(Context)
  if (!c) throw new Error('useConnection was used outside ConnectionProvider.')
  return c
}

/** Subscribes to one chat while it is being viewed. */
export function useTalk(ref: SessionRef): Talk {
  const { live } = useConnection()
  const { hostId, sessionId } = ref
  useEffect(() => live.open({ hostId, sessionId }), [live, hostId, sessionId])
  return useSyncExternalStore(live.subscribe, () => live.talk({ hostId, sessionId }))
}

/** Questions and approvals waiting for an answer. undefined if the computer's pitter cannot report them. */
export function useAsks(): PendingAsk[] | undefined {
  const { live } = useConnection()
  return useSyncExternalStore(live.subscribe, () => live.asks)
}

/** The channel's current state. */
export function useRooms(): RoomsState {
  const { rooms } = useConnection()
  return useSyncExternalStore(rooms.subscribe, () => rooms.state)
}

export const appVersion = Constants.expoConfig?.version ?? ''

/** React Native's WebSocket takes request headers as its third argument. The token does not go in the address. */
const NativeSocket = WebSocket as unknown as new (
  url: string,
  protocols: string[],
  options: { headers: Record<string, string> },
) => Socket

const openSocket = (c: Credentials): Socket =>
  new NativeSocket(`${c.origin.replace(/^http/, 'ws')}/api/v1/ws`, [], {
    headers: { authorization: `Bearer ${c.token}` },
  })

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ kind: 'loading' })
  const [phase, setPhase] = useState<Phase>({ kind: 'connecting' })
  const [lists, setLists] = useState<Lists>(EMPTY)
  const [seenAt, setSeenAt] = useState<number>()
  const [problem, setProblem] = useState<string>()
  // Points only at the current connection, regardless of rendering.
  const linkRef = useRef<ServerLink>(undefined)
  const reloadRef = useRef<(hostId: string) => Promise<void>>(undefined)
  const [live] = useState(() => new Live())
  const [rooms] = useState(() => new Rooms())
  const credentials = session.kind === 'paired' ? session.credentials : undefined

  const forget = useCallback(
    async (revoked: boolean) => {
      linkRef.current?.stop()
      live.clear()
      rooms.clear()
      drafts.clear()
      uploads.clear()
      setLists(EMPTY)
      setSeenAt(undefined)
      setProblem(undefined)
      setSession({ kind: 'unpaired', revoked })
      await deviceVault.clear()
    },
    [live, rooms],
  )

  useEffect(() => {
    deviceVault.load().then(
      (c) => setSession(c ? { kind: 'paired', credentials: c } : { kind: 'unpaired', revoked: false }),
      // If storage cannot be read, treat it as not registered. The value is not deleted.
      () => setSession({ kind: 'unpaired', revoked: false }),
    )
  }, [])

  useEffect(() => {
    if (!credentials) return
    // For repository lists, use only the reply to the last request for each computer.
    const asked = new Map<string, number>()
    const connected = new Set<string>()
    let current = true
    const loadTree = (hostId: string) => {
      const n = (asked.get(hostId) ?? 0) + 1
      asked.set(hostId, n)
      const put = (repos?: Awaited<ReturnType<typeof tree>>) => {
        if (current && asked.get(hostId) === n) setLists((l) => applyTree(l, hostId, repos))
      }
      return tree(fetch, credentials, hostId).then(put, () => put())
    }
    reloadRef.current = loadTree
    const l = new ServerLink(
      { check: () => check(fetch, credentials), socket: () => openSocket(credentials) },
      {
        phase: (p) => {
          setPhase(p)
          if (p.kind !== 'connected') {
            live.closed()
            rooms.stop()
          } else
            rooms.start({
              list: (revision) => channels(fetch, credentials, revision),
              act: (action) => channelAct(fetch, credentials, action),
              skills: () => channelSkills(fetch, credentials),
            })
          // Keep the time of the disconnect as the `as of` time. It does not change while retrying.
          setSeenAt((at) => (p.kind === 'connected' ? undefined : (at ?? Date.now())))
        },
        opened: () => {
          connected.clear()
          setProblem(undefined)
          live.opened((m) => l.send(m))
        },
        message: (m) => {
          live.receive(m)
          if (m.type === 'hosts.changed')
            for (const h of m.hosts) {
              if (h.state !== 'connected') connected.delete(h.id)
              else if (!connected.has(h.id)) {
                connected.add(h.id)
                loadTree(h.id)
              }
            }
          if (m.type === 'tree.changed') loadTree(m.hostId)
          setLists((old) => {
            try {
              return applyMessage(old, m)
            } catch (e) {
              setProblem(e instanceof BadMessage ? e.type : m.type)
              return old
            }
          })
        },
        revoked: () => void forget(true),
      },
    )
    linkRef.current = l
    if (AppState.currentState !== 'background') l.start()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') l.start()
      else if (s === 'background') {
        l.stop()
        live.closed()
        rooms.stop()
        drafts.save()
        // The lists stop at the time the app went to the background.
        setSeenAt((at) => at ?? Date.now())
      }
    })
    return () => {
      current = false
      sub.remove()
      l.stop()
      live.closed()
      rooms.stop()
      linkRef.current = undefined
      reloadRef.current = undefined
    }
  }, [credentials, forget, live, rooms])

  const value = useMemo<Connection>(
    () => ({
      session,
      phase,
      lists,
      ...(seenAt === undefined ? {} : { seenAt }),
      ...(problem === undefined ? {} : { problem }),
      pair: async (target, name) => {
        const c = await claim(fetch, target, name)
        await deviceVault.save(c)
        setSession({ kind: 'paired', credentials: c })
      },
      leave: async () => {
        if (!credentials) return true
        // Disconnect first, so the server closing the connection on removal is not taken as someone else removing it.
        linkRef.current?.stop()
        const told = await unpair(fetch, credentials).then(
          () => true,
          () => false,
        )
        await forget(false)
        return told
      },
      retry: () => linkRef.current?.retryNow(),
      reload: (hostId) => reloadRef.current?.(hostId) ?? Promise.resolve(),
      live,
      rooms,
    }),
    [session, phase, lists, seenAt, problem, credentials, forget, live, rooms],
  )
  return <Context.Provider value={value}>{children}</Context.Provider>
}
