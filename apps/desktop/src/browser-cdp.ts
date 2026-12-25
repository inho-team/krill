import type { BrowserHost } from '@pitter/server'
import type { Debugger } from 'electron'

type Cdp = Awaited<ReturnType<BrowserHost['cdp']>>
type Dbg = Pick<Debugger, 'sendCommand' | 'on' | 'off'>
/** 세션마다 부모와, 답을 기다리는 명령. */
type Sessions = Map<string, { parent: string; waiting: Set<(e: Error) => void> }>

const known = new WeakMap<Dbg, Sessions>()

/**
 * Electron은 사라진 iframe에 이미 보낸 명령에 답하지 않는다(디버거를 뗄 때에야 실패한다).
 * 그 답을 기다리느라 디버거를 떼지 못하는 일이 없게, 세션이 끝나면 바로 실패시킨다.
 */
function sessionsOf(dbg: Dbg): Sessions {
  const old = known.get(dbg)
  if (old) return old
  const all: Sessions = new Map()
  known.set(dbg, all)
  const end = (id: string) => {
    const s = all.get(id)
    if (!s) return
    all.delete(id)
    for (const fail of s.waiting) fail(new Error('iframe이 사라졌다'))
    // 안쪽 iframe의 끝은 따로 알려 오지 않을 수 있다.
    for (const [child, { parent }] of all) if (parent === id) end(child)
  }
  dbg.on('message', (_e, method, p: { sessionId: string }, parent) => {
    if (method === 'Target.attachedToTarget') all.set(p.sessionId, { parent, waiting: new Set() })
    if (method === 'Target.detachedFromTarget') end(p.sessionId)
  })
  // 떼면 Electron이 남은 명령을 스스로 실패시킨다.
  dbg.on('detach', () => all.clear())
  return all
}

export function cdpOf(dbg: Dbg): Cdp {
  const sessions = sessionsOf(dbg)
  return {
    send: (method, params = {}, sessionId) => {
      const sent = dbg.sendCommand(method, params, sessionId)
      const waiting = sessionId === undefined ? undefined : sessions.get(sessionId)?.waiting
      if (!waiting) return sent
      return new Promise((ok, fail) => {
        waiting.add(fail)
        void sent.then(ok, fail).finally(() => waiting.delete(fail))
      })
    },
    on: (listener) => {
      const on = (_e: unknown, method: string, params: unknown, sessionId: string) =>
        listener(method, params, sessionId || undefined)
      dbg.on('message', on)
      return () => void dbg.off('message', on)
    },
  }
}
