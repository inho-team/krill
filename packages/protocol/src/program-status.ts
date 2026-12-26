import * as z from 'zod'

/**
 * Reads and writes the signal (OSC 7501) with which a program tells the terminal its status.
 * Based on src/shared/program-status in orca (MIT). See packages/daemon/NOTICE.md for the source.
 */
export const PROGRAM_STATES = ['idle', 'working', 'done', 'blocked', 'error'] as const
export type ProgramState = (typeof PROGRAM_STATES)[number]

/** Why it is blocked. */
export const PROGRAM_STATUS_KINDS = ['permission', 'question', 'auth'] as const
export type ProgramStatusKind = (typeof PROGRAM_STATUS_KINDS)[number]

/** Status that an agent running in a terminal reported by itself. */
export const AgentState = z.object({
  state: z.enum(PROGRAM_STATES),
  app: z.string().optional(),
  title: z.string().optional(),
  msg: z.string().optional(),
  /** When it entered this state (daemon time, ms). Unchanged when only the text changes. */
  at: z.number(),
})
export type AgentState = z.infer<typeof AgentState>

export type ProgramStatusReport = {
  state: ProgramState | 'clear'
  /** If absent, the program itself; otherwise a pane or subagent under it. */
  id?: string
  app?: string
  title?: string
  msg?: string
}

const PREFIX = '\x1b]7501;'
const END = '\x1b\\'

/** Reply that says we support this. Some programs send their status only after receiving it. */
export const PROGRAM_STATUS_REPLY = `${PREFIX}?:states=${PROGRAM_STATES.join(',')}:kinds=${PROGRAM_STATUS_KINDS.join(',')}${END}`

/** The 4096 bytes of a full sequence minus the 9 bytes at the start and end. */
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
// oxlint-disable-next-line no-control-regex -- filters control characters out of the text
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g

const utf8 = (s: string) => new TextEncoder().encode(s)

/** Reads the body after `OSC 7501;`. undefined for a report to discard. */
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

/** This one value makes the whole report be discarded. */
function breaksLimit(key: string, value: string): boolean {
  if (key.length > MAX_KEY) return true
  if (key === 'app') return value.length > MAX_APP
  // Ignoring a bad id would misread it as the status of the program itself.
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

// This package is also used on the screen and the phone, so it uses atob and btoa instead of Buffer.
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

/** Replaces control characters with spaces and carries only as much as the receiver will not discard. */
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
  /** Only carried when blocked. */
  kind?: ProgramStatusKind
  app?: string
  title?: string
  msg?: string
}

/** Builds a signal that can be written to the terminal as is. */
export function formatProgramStatus({ state, kind, app, title, msg }: ProgramStatus): string {
  if (app !== undefined && (app.length > MAX_APP || !APP.test(app)))
    throw new RangeError(`app not allowed in a status signal: ${JSON.stringify(app)}`)
  const pairs = [
    `state=${state}`,
    ...(app === undefined ? [] : [`app=${app}`]),
    ...(state === 'blocked' && kind ? [`kind=${kind}`] : []),
    ...(title ? [`title=${encode(title, TEXT.title.decoded)}`] : []),
    ...(msg ? [`msg=${encode(msg, TEXT.msg.decoded)}`] : []),
  ]
  return `${PREFIX}${pairs.join(':')}${END}`
}
