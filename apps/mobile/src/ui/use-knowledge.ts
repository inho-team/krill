import type { KnowledgeSource } from '@pitter/protocol'
import { File } from 'expo-file-system'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { chat, RequestFailed } from '../connection/api'
import { knowledge, type Knowledge } from '../connection/knowledge'
import { useConnection } from '../connection/provider'
import { t, type TextKey } from '../i18n'
import { heldId } from '../state/attach'
import {
  FileAdder,
  findSource,
  knowledgeProblem,
  refusedFile,
  type AddFile,
  type FoundSource,
} from '../state/knowledge'
import { useReading } from './use-reading'
import { useWork, type Act } from './use-work'

/** 지식 요청. 등록이 풀리면 없다. */
export function useKnowledgeApi(): Knowledge | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? knowledge(fetch, c) : undefined), [c])
}

/** 지식에서 읽은 값을 지금 상태로 유지한다. */
export function useKnowledge<T>(key: string, load: (api: Knowledge) => Promise<T>) {
  return useReading(key, useKnowledgeApi(), load, 'knowledge.changed', (e) => knowledgeProblem(t, e))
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

/** 지식의 일. conflict는 이름이 겹칠 때처럼 하는 일마다 다른 문구다. */
export const useAct = (conflict?: TextKey): Act => useWork((e) => knowledgeProblem(t, e, conflict))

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
