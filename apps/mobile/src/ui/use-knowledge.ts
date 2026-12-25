import type { KnowledgeSource } from '@pitter/protocol'
import { File } from 'expo-file-system'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { chat, RequestFailed } from '../connection/api'
import { knowledge, type Knowledge } from '../connection/knowledge'
import { useConnection } from '../connection/provider'
import { t, type TextKey } from '../i18n'
import { unlock } from '../state/admin'
import { heldId } from '../state/attach'
import {
  FileAdder,
  findSource,
  knowledgeProblem,
  refusedFile,
  type AddFile,
  type FoundSource,
} from '../state/knowledge'

/** 지식 요청. 등록이 풀리면 없다. */
export function useKnowledgeApi(): Knowledge | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? knowledge(fetch, c) : undefined), [c])
}

/**
 * 읽은 값을 지금 상태로 유지한다. 컴퓨터의 알림에는 내용이 없어 바뀔 때마다 다시 읽고, 읽는 동안 온 알림은
 * 모아서 한 번만 더 읽는다. 끊긴 동안에도 마지막으로 읽은 것은 남긴다. key가 바뀌면 새로 읽는다.
 */
export function useKnowledge<T>(key: string, load: (api: Knowledge) => Promise<T>) {
  const api = useKnowledgeApi()
  const { live, phase } = useConnection()
  const connected = phase.kind === 'connected'
  const [state, set] = useState<{ key: string; data?: T; problem?: string }>()
  const latest = useRef(load)
  const reload = useRef(() => {})
  useEffect(() => {
    latest.current = load
  })
  useEffect(() => {
    if (!api || !connected) return
    let on = true
    let busy = false
    let again = false
    const go = async () => {
      again = true
      if (busy) return
      busy = true
      while (on && again) {
        again = false
        try {
          const data = await latest.current(api)
          if (on) set({ key, data })
        } catch (e) {
          const problem = knowledgeProblem(t, e)
          if (on) set((s) => (s?.key === key ? { ...s, problem } : { key, problem }))
        }
      }
      busy = false
    }
    reload.current = () => void go()
    void go()
    const off = live.join({
      receive: (m) => {
        if (m.type === 'knowledge.changed') void go()
      },
      closed: () => undefined,
    })
    return () => {
      on = false
      off()
    }
  }, [api, connected, live, key])
  const now = state?.key === key ? state : undefined
  return { data: now?.data, problem: now?.problem, reload: useCallback(() => reload.current(), []) }
}

/** 답이 가리키는 자료를 찾는다. 새 판의 목록에 없는 것만 따로 묻는다. */
export function useFound(
  topicId: string,
  sources: KnowledgeSource[] | undefined,
  wanted: string[],
): (id: string) => FoundSource {
  const api = useKnowledgeApi()
  const connected = useConnection().phase.kind === 'connected'
  const [old, setOld] = useState<Record<string, FoundSource>>({})
  const ask = sources
    ? [...new Set(wanted)].filter((id) => !old[id] && !sources.some((s) => s.id === id)).join(' ')
    : ''
  useEffect(() => {
    if (!api || !connected || !ask) return
    let on = true
    for (const id of ask.split(' '))
      findSource((x) => api.source(topicId, x), [], id)
        .catch((e: unknown): FoundSource => {
          if (!(e instanceof RequestFailed)) throw e
          return { state: 'failed' }
        })
        .then((found) => {
          if (on) setOld((o) => ({ ...o, [id]: found }))
        })
    return () => void (on = false)
  }, [api, connected, topicId, ask])
  return (id) => {
    const source = sources?.find((s) => s.id === id)
    return source ? { state: 'current', source } : (old[id] ?? { state: 'loading' })
  }
}

type AdminWork = (token: string) => Promise<void>

/** 누른 일의 진행과 오류. admin으로 부르면 관리 잠금을 먼저 확인하고, 잠겨 있으면 PIN을 받은 뒤에 한다. */
export function useAct(conflict?: TextKey) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [waiting, setWaiting] = useState<{ work: AdminWork }>()
  const run = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try {
      await work()
    } catch (e) {
      setProblem(knowledgeProblem(t, e, conflict))
    } finally {
      setBusy(false)
    }
  }
  const admin = async (work: AdminWork) => {
    const token = unlock.token()
    setProblem('')
    if (!token) return setWaiting({ work })
    setWaiting(undefined)
    await run(async () => {
      try {
        await work(token)
      } catch (e) {
        // 컴퓨터가 잠금을 다시 걸었다. PIN을 다시 묻는다.
        if (!(e instanceof RequestFailed) || e.code !== 'locked') throw e
        unlock.clear()
        setWaiting({ work })
      }
    })
  }
  return {
    busy,
    problem,
    run: (work: () => Promise<void>) => void run(work),
    admin: (work: AdminWork) => void admin(work),
    /** PIN을 기다리는 일이 있다. */
    locked: !!waiting,
    unlocked: () => waiting && void admin(waiting.work),
    giveUp: () => setWaiting(undefined),
  }
}
export type Act = ReturnType<typeof useAct>

const adder = new FileAdder()

/** 고른 파일을 올려 넣는다. 화면을 옮겨도 이어진다. */
export function useFileAdder(topicId: string) {
  const { session } = useConnection()
  const { now, notes } = useSyncExternalStore(adder.subscribe, () => adder.state)
  const c = session.kind === 'paired' ? session.credentials : undefined
  const add = (files: AddFile[]) => {
    if (!c) return
    const api = knowledge(fetch, c)
    const one = async (f: AddFile): Promise<string | undefined> => {
      const refused = refusedFile(f)
      if (refused) return t(refused)
      const { uri, headers } = chat(fetch, c).hold(f.name)
      const r = await new File(f.uri).upload(uri, { headers }).catch(() => undefined)
      const held = r ? heldId(r.status, r.body) : { why: t('attach.unreachable') }
      if ('why' in held) return held.why || t('knowledge.error.internal')
      try {
        const { duplicate } = await api.add(topicId, { kind: 'file', file: held.id })
        return duplicate ? t('knowledge.add.duplicate') : undefined
      } catch (e) {
        return knowledgeProblem(t, e)
      }
    }
    void adder.add(topicId, files, one)
  }
  return {
    /** 다른 주제에 올리는 중이어도 새로 고를 수 없다. */
    busy: !!now,
    now: now?.topicId === topicId ? now : undefined,
    notes: notes.filter((n) => n.topicId === topicId),
    add,
    clear: () => adder.clear(),
  }
}
