import * as z from 'zod'

/**
 * 프로그램이 터미널에 자기 상태를 알리는 신호(OSC 7501)를 읽고 쓴다.
 * orca(MIT)의 src/shared/program-status를 바탕으로 썼다. 출처는 packages/daemon/NOTICE.md에 있다.
 */
export const PROGRAM_STATES = ['idle', 'working', 'done', 'blocked', 'error'] as const
export type ProgramState = (typeof PROGRAM_STATES)[number]

/** blocked인 까닭. */
export const PROGRAM_STATUS_KINDS = ['permission', 'question', 'auth'] as const
export type ProgramStatusKind = (typeof PROGRAM_STATUS_KINDS)[number]

/** 터미널에서 도는 에이전트가 스스로 알린 상태. */
export const AgentState = z.object({
  state: z.enum(PROGRAM_STATES),
  app: z.string().optional(),
  title: z.string().optional(),
  msg: z.string().optional(),
  /** 이 상태가 된 때(데몬 시각, ms). 글만 바뀌면 그대로다. */
  at: z.number(),
})
export type AgentState = z.infer<typeof AgentState>

export type ProgramStatusReport = {
  state: ProgramState | 'clear'
  /** 없으면 프로그램 자신, 있으면 그 아래의 창이나 하위 에이전트. */
  id?: string
  app?: string
  title?: string
  msg?: string
}

const PREFIX = '\x1b]7501;'
const END = '\x1b\\'

/** 지원한다는 답. 이 답을 받아야 상태를 보내는 프로그램이 있다. */
export const PROGRAM_STATUS_REPLY = `${PREFIX}?:states=${PROGRAM_STATES.join(',')}:kinds=${PROGRAM_STATUS_KINDS.join(',')}${END}`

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
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g

const utf8 = (s: string) => new TextEncoder().encode(s)

/** `OSC 7501;` 뒤의 본문을 읽는다. 버릴 보고는 undefined. */
export function parseProgramStatus(body: string): 'query' | ProgramStatusReport | undefined {
  if (utf8(body).length > MAX_BODY) return undefined
  if (body.trim() === '?') return 'query'
  const found: Record<string, string> = {}
  for (const pair of body.split(':')) {
    const at = pair.indexOf('=')
    if (at < 0) continue
    const key = pair.slice(0, at).trim()
    const value = pair.slice(at + 1).trim()
    if (breaksLimit(key, value)) return undefined
    if (!KEY.test(key) || !VALUE.test(value)) continue
    const text = key === 'msg' || key === 'title' ? decode(value, TEXT[key].decoded) : value
    if (text === undefined) return undefined
    found[key] = text
  }
  return report(found)
}

/** 이 값 하나 때문에 보고 전체를 버린다. */
function breaksLimit(key: string, value: string): boolean {
  if (key.length > MAX_KEY) return true
  if (key === 'app') return value.length > MAX_APP
  // 잘못된 id를 무시하면 프로그램 자신의 상태로 잘못 읽는다.
  if (key === 'id') return value.length > MAX_ID || !ID.test(value)
  return (key === 'msg' || key === 'title') && value.length > TEXT[key].encoded
}

function report({ state, id, app, title, msg }: Record<string, string>): ProgramStatusReport | undefined {
  if (state !== 'clear' && !isState(state)) return undefined
  return {
    state,
    ...(id ? { id } : {}),
    ...(app && APP.test(app) ? { app } : {}),
    ...(title ? { title } : {}),
    ...(msg ? { msg } : {}),
  }
}

const isState = (s: string | undefined): s is ProgramState => PROGRAM_STATES.some((x) => x === s)

// 화면과 폰에서도 쓰는 패키지라 Buffer 대신 atob·btoa를 쓴다.
function decode(encoded: string, max: number): string | undefined {
  if (!BASE64.test(encoded)) return undefined
  try {
    const bytes = Uint8Array.from(atob(encoded.replace(/=+$/, '')), (c) => c.charCodeAt(0))
    if (bytes.length > max) return undefined
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.search(CONTROL) < 0 ? text : undefined
  } catch {
    return undefined
  }
}

/** 제어 문자는 빈칸으로 바꾸고, 받는 쪽이 버리지 않을 길이까지만 싣는다. */
function encode(text: string, max: number): string {
  let binary = ''
  for (const char of text.replace(CONTROL, ' ')) {
    const bytes = utf8(char)
    if (binary.length + bytes.length > max) break
    binary += String.fromCharCode(...bytes)
  }
  return btoa(binary)
}

export type ProgramStatus = {
  state: ProgramState | 'clear'
  /** blocked에만 싣는다. */
  kind?: ProgramStatusKind
  app?: string
  title?: string
  msg?: string
}

/** 터미널에 그대로 쓸 신호를 만든다. */
export function formatProgramStatus({ state, kind, app, title, msg }: ProgramStatus): string {
  if (app !== undefined && (app.length > MAX_APP || !APP.test(app)))
    throw new RangeError(`상태 신호에 쓸 수 없는 app: ${JSON.stringify(app)}`)
  const pairs = [
    `state=${state}`,
    ...(app === undefined ? [] : [`app=${app}`]),
    ...(state === 'blocked' && kind ? [`kind=${kind}`] : []),
    ...(title ? [`title=${encode(title, TEXT.title.decoded)}`] : []),
    ...(msg ? [`msg=${encode(msg, TEXT.msg.decoded)}`] : []),
  ]
  return `${PREFIX}${pairs.join(':')}${END}`
}
