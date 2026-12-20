import * as z from 'zod'
import { AgentState, STATES } from './protocol.js'

/**
 * 프로그램이 터미널에 자기 상태를 알리는 신호(OSC 7501)를 읽는다.
 * orca(MIT)의 src/shared/program-status를 바탕으로 썼다. 출처는 NOTICE.md에 있다.
 */
const KINDS = ['permission', 'question', 'auth']

export type StatusReport = {
  state: (typeof STATES)[number] | 'clear'
  /** 없으면 프로그램 자신, 있으면 그 아래의 창이나 하위 에이전트. */
  id?: string
  app?: string
  title?: string
  msg?: string
}

/** 지원한다는 답. 이 답을 받아야 상태를 보내는 프로그램이 있다. */
export const STATUS_REPLY = `\x1b]7501;?:states=${STATES.join(',')}:kinds=${KINDS.join(',')}\x1b\\`

/** 시퀀스 전체 4096바이트에서 앞뒤 9바이트를 뺀 값. */
const MAX_BODY = 4087
const MAX_KEY = 16
const MAX_APP = 32
const MAX_ID = 128
const TEXT = { msg: { encoded: 2732, decoded: 2048 }, title: { encoded: 256, decoded: 192 } }
const KEY = /^[a-z]+$/
const VALUE = /^[A-Za-z0-9_.,+/=-]*$/
const APP = /^[A-Za-z0-9_.+-]+$/
const ID = /^[A-Za-z0-9_.+-]{1,32}(\/[A-Za-z0-9_.+-]{1,32}){0,7}$/
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/
// oxlint-disable-next-line no-control-regex -- 글에 든 제어 문자를 거른다
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

/** `OSC 7501;` 뒤의 본문을 읽는다. 버릴 보고는 undefined. */
export function parseStatus(body: string): 'query' | StatusReport | undefined {
  if (Buffer.byteLength(body) > MAX_BODY) return undefined
  if (body.trim() === '?') return 'query'
  const found: Record<string, string> = {}
  for (const pair of body.split(':')) {
    const at = pair.indexOf('=')
    if (at < 0) continue
    const key = pair.slice(0, at).trim()
    const value = pair.slice(at + 1).trim()
    if (key.length > MAX_KEY || (key === 'app' && value.length > MAX_APP)) return undefined
    // 잘못된 id를 무시하면 프로그램 자신의 상태로 잘못 읽는다.
    if (key === 'id' && (value.length > MAX_ID || !ID.test(value))) return undefined
    const limit = key === 'msg' || key === 'title' ? TEXT[key] : undefined
    if (limit && value.length > limit.encoded) return undefined
    if (!KEY.test(key) || !VALUE.test(value)) continue
    const text = limit ? decode(value, limit.decoded) : value
    if (text === undefined) return undefined
    found[key] = text
  }
  const { state, id, app, title, msg } = found
  if (state !== 'clear' && !isState(state)) return undefined
  return {
    state,
    ...(id ? { id } : {}),
    ...(app && APP.test(app) ? { app } : {}),
    ...(title ? { title } : {}),
    ...(msg ? { msg } : {}),
  }
}

const isState = (s: string | undefined): s is (typeof STATES)[number] => STATES.some((x) => x === s)

function decode(encoded: string, max: number): string | undefined {
  if (!BASE64.test(encoded)) return undefined
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length > max) return undefined
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return CONTROL.test(text) ? undefined : text
  } catch {
    return undefined
  }
}

/** session.json에 저장하는 모양. asks는 id가 붙은 요청(blocked)이다. */
const SavedStatus = z.object({ root: AgentState.optional(), asks: z.record(z.string(), AgentState).optional() })
export type SavedStatus = z.infer<typeof SavedStatus>

const MAX_ASKS = 256

/** 터미널 하나에서 도는 프로그램의 마지막 상태. */
export class AgentStatus {
  private root: AgentState | undefined
  private readonly asks: Map<string, AgentState>

  /** 파일에서 읽은 값이라 모양이 다를 수 있다. 다르면 버린다. */
  constructor(saved?: unknown) {
    const { root, asks } = SavedStatus.safeParse(saved).data ?? {}
    this.root = root
    this.asks = new Map(Object.entries(asks ?? {}))
  }

  apply({ id, state, ...text }: StatusReport, now: number): void {
    if (id === undefined) {
      if (state === 'clear') this.reset()
      else this.root = { state, ...text, at: this.root?.state === state ? this.root.at : now }
      return
    }
    if (state === 'blocked') {
      const at = this.asks.get(id)?.at ?? now
      if (!this.asks.has(id) && this.asks.size >= MAX_ASKS) this.asks.delete(this.asks.keys().next().value!)
      this.asks.set(id, { state, ...text, at })
      return
    }
    this.asks.delete(id)
    if (state !== 'clear') return
    for (const key of this.asks.keys()) if (key.startsWith(`${id}/`)) this.asks.delete(key)
  }

  /** 프로그램이 끝났다. */
  reset(): void {
    this.root = undefined
    this.asks.clear()
  }

  /** 보일 상태. 프로그램 자신의 요청이나 오류, 그다음 가장 오래된 요청을 앞세운다. */
  get current(): AgentState | undefined {
    if (this.root?.state === 'blocked' || this.root?.state === 'error') return this.root
    return this.asks.values().next().value ?? this.root
  }

  get saved(): SavedStatus | undefined {
    if (!this.root && this.asks.size === 0) return undefined
    return {
      ...(this.root ? { root: this.root } : {}),
      ...(this.asks.size ? { asks: Object.fromEntries(this.asks) } : {}),
    }
  }
}
