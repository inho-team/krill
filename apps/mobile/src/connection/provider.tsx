import Constants from 'expo-constants'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'
import { applyMessage, applyTree, BadMessage, EMPTY, type Lists } from '../state/lists'
import { check, claim, tree, unpair, type Credentials } from './api'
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
}

const Context = createContext<Connection | undefined>(undefined)

export function useConnection(): Connection {
  const c = useContext(Context)
  if (!c) throw new Error('ConnectionProvider 밖에서 썼다.')
  return c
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
  const link = useRef<ServerLink>(undefined)
  const credentials = session.kind === 'paired' ? session.credentials : undefined

  const forget = useCallback(async (revoked: boolean) => {
    link.current?.stop()
    setLists(EMPTY)
    setSeenAt(undefined)
    setProblem(undefined)
    setSession({ kind: 'unpaired', revoked })
    await deviceVault.clear()
  }, [])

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
      tree(fetch, credentials, hostId).then(put, () => put())
    }
    const l = new ServerLink(
      { check: () => check(fetch, credentials), socket: () => openSocket(credentials) },
      {
        phase: (p) => {
          setPhase(p)
          // 끊긴 때를 `기준` 시각으로 남긴다. 다시 시도하는 동안에는 바꾸지 않는다.
          setSeenAt((at) => (p.kind === 'connected' ? undefined : (at ?? Date.now())))
        },
        opened: () => {
          connected.clear()
          setProblem(undefined)
        },
        message: (m) => {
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
    link.current = l
    if (AppState.currentState !== 'background') l.start()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') l.start()
      else if (s === 'background') {
        l.stop()
        // 목록은 앱이 뒤로 간 때에 멈춘다.
        setSeenAt((at) => at ?? Date.now())
      }
    })
    return () => {
      current = false
      sub.remove()
      l.stop()
      link.current = undefined
    }
  }, [credentials, forget])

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
        link.current?.stop()
        const told = await unpair(fetch, credentials).then(
          () => true,
          () => false,
        )
        await forget(false)
        return told
      },
      retry: () => link.current?.retryNow(),
    }),
    [session, phase, lists, seenAt, problem, credentials, forget],
  )
  return <Context.Provider value={value}>{children}</Context.Provider>
}
