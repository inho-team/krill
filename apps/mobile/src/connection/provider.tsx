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
  /** revoked: 컴퓨터가 이 폰의 등록을 해제해서 끊겼다. */
  | { kind: 'unpaired'; revoked: boolean }
  | { kind: 'paired'; credentials: Credentials }

export type Connection = {
  session: Session
  phase: Phase
  lists: Lists
  /** 목록이 마지막으로 맞았던 때. */
  seenAt?: number
  /** 읽지 못한 메시지의 종류. */
  problem?: string
  pair(target: PairTarget, name: string): Promise<void>
  /** 이 폰의 등록을 해제한다. 서버에 닿지 않아 폰에서만 지웠으면 false다. */
  leave(): Promise<boolean>
  retry(): void
  /** 컴퓨터 하나의 저장소 목록을 지금 다시 읽는다. */
  /** 저장소 목록을 다시 읽는다. 읽기를 마치면(실패해도) 끝난다. */
  reload(hostId: string): Promise<void>
  /** 대화 구독과 요청. 연결이 바뀌어도 같은 것을 쓴다. */
  live: Live
  /** 채널. 연결된 동안에만 새로 받는다. */
  rooms: Rooms
}

const Context = createContext<Connection | undefined>(undefined)

export function useConnection(): Connection {
  const c = useContext(Context)
  if (!c) throw new Error('ConnectionProvider 밖에서 썼다.')
  return c
}

/** 대화 하나를 보는 동안 구독한다. */
export function useTalk(ref: SessionRef): Talk {
  const { live } = useConnection()
  const { hostId, sessionId } = ref
  useEffect(() => live.open({ hostId, sessionId }), [live, hostId, sessionId])
  return useSyncExternalStore(live.subscribe, () => live.talk({ hostId, sessionId }))
}

/** 답을 기다리는 질문과 승인. 컴퓨터의 pitter가 알려 주지 못하면 undefined다. */
export function useAsks(): PendingAsk[] | undefined {
  const { live } = useConnection()
  return useSyncExternalStore(live.subscribe, () => live.asks)
}

/** 채널의 지금 상태. */
export function useRooms(): RoomsState {
  const { rooms } = useConnection()
  return useSyncExternalStore(rooms.subscribe, () => rooms.state)
}

export const appVersion = Constants.expoConfig?.version ?? ''

/** React Native의 WebSocket은 셋째 인자로 요청 헤더를 받는다. 토큰을 주소에 넣지 않는다. */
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
  // 렌더와 상관없이 지금 연결만 가리킨다.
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
      // 저장소를 읽지 못하면 등록이 없는 것으로 본다. 값은 지우지 않는다.
      () => setSession({ kind: 'unpaired', revoked: false }),
    )
  }, [])

  useEffect(() => {
    if (!credentials) return
    // 저장소 목록은 컴퓨터마다 마지막 요청의 답만 쓴다.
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
          // 끊긴 때를 `기준` 시각으로 남긴다. 다시 시도하는 동안에는 바꾸지 않는다.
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
        // 목록은 앱이 뒤로 간 때에 멈춘다.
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
        // 먼저 끊는다. 서버가 해제하며 닫은 연결을 남이 해제한 것으로 보지 않게 한다.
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
