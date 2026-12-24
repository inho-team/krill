import { CUT_HEADER, UNLOCK_HEADER, UNLOCK_MS } from '@pitter/protocol'
import { useSyncExternalStore } from 'react'
import { ApiFailure } from '../api/client.js'

const KEY = 'pitter.unlock'

/** unlock: 잠금을 풀어 달라. cut: 이 요청으로 접속이 끊겨도 되는지. */
export type Question = 'unlock' | 'cut'

/** 원격 관리 잠금. 해제 토큰을 갖고 있고, 겹친 물음을 창 하나로 모은다. */
export type UnlockGate = {
  token(): string | undefined
  save(token: string): void
  clear(): void
  /** 창을 띄우고 답을 기다린다. 같은 물음이 떠 있으면 그 답을 함께 쓴다. */
  ask(q: Question): Promise<boolean>
  question(): Question | undefined
  answer(ok: boolean): void
  subscribe(cb: () => void): () => void
}

export function createUnlockGate(storage: Storage): UnlockGate {
  const waiting = new Map<Question, { answer: Promise<boolean>; resolve(ok: boolean): void }>()
  const listeners = new Set<() => void>()
  const changed = () => listeners.forEach((l) => l())
  const question = () => waiting.keys().next().value
  const clear = () => storage.removeItem(KEY)
  return {
    // iOS가 홈 화면 앱을 다시 읽어도 이어지게 세션 저장소에 둔다. 시각은 이 기기의 시계로만 잰다.
    token: () => {
      const raw = storage.getItem(KEY)
      if (!raw) return undefined
      const { token, until } = JSON.parse(raw) as { token: string; until: number }
      return until > Date.now() ? token : undefined
    },
    save: (token) => storage.setItem(KEY, JSON.stringify({ token, until: Date.now() + UNLOCK_MS })),
    clear,
    ask: (q) => {
      const same = waiting.get(q)
      if (same) return same.answer
      let resolve: (ok: boolean) => void = () => {}
      const answer = new Promise<boolean>((r) => (resolve = r))
      waiting.set(q, { answer, resolve })
      changed()
      return answer
    },
    question,
    answer: (ok) => {
      const q = question()
      if (!q) return
      const w = waiting.get(q)!
      waiting.delete(q)
      w.resolve(ok)
      changed()
    },
    subscribe: (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
  }
}

export const useQuestion = (gate: UnlockGate) => useSyncExternalStore(gate.subscribe, gate.question)

/** 사용자가 잠금 창이나 끊김 확인에서 취소해 끝난 오류. */
const declined = new WeakSet<object>()
/** 사용자가 스스로 취소했다. 오류로 보이지 않는다. */
export const isDeclined = (e: unknown) => typeof e === 'object' && e !== null && declined.has(e)
/** 잠금이 풀린 시간이 지나 거절됐다. */
export const isLocked = (e: unknown) => e instanceof ApiFailure && e.error.code === 'locked'

/** 잠긴 요청은 풀고, 접속을 끊는 요청은 확인한 뒤 다시 보낸다. 물음마다 한 번만 묻는다. */
export async function sendAdmin<T>(
  gate: UnlockGate,
  send: (headers: Record<string, string>) => Promise<T>,
  opts: { quiet?: boolean } = {},
): Promise<T> {
  const asked = new Set<Question>()
  for (;;) {
    const token = gate.token()
    try {
      return await send({
        ...(token ? { [UNLOCK_HEADER]: token } : {}),
        ...(asked.has('cut') ? { [CUT_HEADER]: '1' } : {}),
      })
    } catch (e) {
      const code = e instanceof ApiFailure ? e.error.code : undefined
      const q: Question | undefined = code === 'locked' ? 'unlock' : code === 'would_disconnect' ? 'cut' : undefined
      // 겹친 요청이 그사이 새로 푼 토큰은 버리지 않는다.
      if (q === 'unlock' && gate.token() === token) gate.clear()
      if (!q || opts.quiet || asked.has(q)) throw e
      if (q === 'cut' || !gate.token())
        if (!(await gate.ask(q))) {
          declined.add(e as object)
          throw e
        }
      asked.add(q)
    }
  }
}
