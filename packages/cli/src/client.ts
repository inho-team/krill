import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CLI_VERSION_HEADER, CliConnection } from '@pitter/protocol'
import * as z from 'zod'
import type { Io } from './run.js'

/** The command could not do its work (exit code 1). The message is shown as is. */
export class CliError extends Error {
  constructor(
    message: string,
    /** Error code given by the server. */
    readonly code?: string,
  ) {
    super(message)
  }
}

/** The agent cannot use the browser space right now (exit code 3). Waiting is enough. */
export const isWaiting = (code: string | undefined) => code === 'user_in_control' || code === 'waiting_approval'

/** It is unknown whether the request was handled. Sending commands tell the caller to run again with the same request ID. */
export class OutcomeUnknown extends CliError {}

const OFF = 'The Pitter app is not running. Open the app and try again.'
// When the app crashed and another program uses the port in the connection info left behind.
const STRANGER = 'The Pitter app does not seem to be running (another program answered). Open the app and try again.'
const SANDBOX = 'The sandbox blocked the connection to Pitter. Run the same command again with escalated permissions.'
// When a command installed on another device connects to Pitter on the local Mac.
const AWAY =
  "Cannot connect to Pitter on the user's Mac. Check that the Mac is awake, that Pitter is running, and that this device was not revoked in the Pitter settings."
const AWAY_SANDBOX = `${AWAY} Inside a sandbox, run the same command again with escalated permissions.`
const REVOKED = 'This device was revoked. Install again from the Pitter settings.'
const NO_REMOTE =
  'The Pitter connection info on this device is missing or damaged. Install again from the Pitter settings.'
/** Errors raised before the connection is made. The request was not sent. */
const NOT_SENT = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
])
/** Shape of errors from the Pitter server (ApiError). */
const Failure = z.object({ code: z.string(), message: z.string() })
const TIMEOUT_MS = 10_000
/** If the local Mac is asleep, fetch gives up connecting after about 10 seconds. Waits long enough to hear that answer. */
const AWAY_TIMEOUT_MS = 15_000

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | undefined)?.code
const blocked = (code: string | undefined) => code === 'EPERM' || code === 'EACCES'

type Target = {
  url: string
  token?: string
  /** Connects from another device to the local Mac. */ away: boolean
  version?: string
}

/** Location of the connection info file. Launchers under the old name (krill) pass it as KRILL_CONNECTION. */
export const connectionFile = (io: Io) => io.env.PITTER_CONNECTION || io.env.KRILL_CONNECTION

/** When a command from before the rename receives the new bundle, only its body changes. The pitter launcher is placed only after one more update. */
const halfRenamed = (io: Io) => !io.env.PITTER_CONNECTION && !existsSync(join(io.home, '.local', 'bin', 'pitter'))

/** Connection info of a command installed on another device. The launcher passes the file location. undefined for the Pitter app's own command. */
export function remote(io: Io): (CliConnection & { version: string }) | undefined {
  const file = connectionFile(io)
  if (!file) return undefined
  let saved: unknown
  let version = ''
  try {
    saved = json(readFileSync(file, 'utf8'))
    version = readFileSync(join(dirname(file), 'current'), 'utf8')
  } catch (e) {
    if (blocked(codeOf(e))) throw new CliError(SANDBOX)
  }
  const parsed = CliConnection.safeParse(saved)
  if (!parsed.success || new URL(parsed.data.url).protocol !== 'https:') throw new CliError(NO_REMOTE)
  return { ...parsed.data, version }
}

/** Reads the connection info written by the app. File contents are not put in errors (they hold a token). */
function connection(io: Io): Target {
  const far = remote(io)
  if (far) return { ...far, away: true }
  const support = join(io.home, 'Library/Application Support')
  // If the app has not been updated yet, the connection info is only in the old folder.
  const dir =
    io.env.PITTER_USER_DATA ||
    io.env.KRILL_USER_DATA ||
    ['Pitter', 'krill'].map((d) => join(support, d)).find((d) => existsSync(join(d, 'cli.json'))) ||
    join(support, 'Pitter')
  let text: string
  try {
    text = readFileSync(join(dir, 'cli.json'), 'utf8')
  } catch (e) {
    if (codeOf(e) === 'ENOENT') throw new CliError(OFF)
    if (blocked(codeOf(e))) throw new CliError(SANDBOX)
    throw new CliError(`Cannot read the Pitter connection info (${codeOf(e) ?? 'unknown error'}).`)
  }
  const parsed = CliConnection.safeParse(json(text))
  if (!parsed.success) throw new CliError('The Pitter connection info is damaged. Restart the Pitter app.')
  return { ...parsed.data, away: false }
}

/** Commands that already reported a version difference. A command that waits in slices asks several times. */
const told = new WeakSet<Io>()

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Calls a CLI-only path and checks the shape of the response. */
export async function call<T>(
  io: Io,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  limitMs?: number,
): Promise<T> {
  const at = connection(io)
  const timeoutMs = limitMs ?? (at.away ? AWAY_TIMEOUT_MS : TIMEOUT_MS)
  return exchange(io, at, method, `/cli/v1${path}`, schema, body, timeoutMs, AbortSignal.timeout(timeoutMs), whole)
}

const whole = (res: Response) => res.text()

/** Calls paths that work even before registration (the install bundle, claiming a code). */
export async function request<T>(
  io: Io,
  url: string,
  method: 'GET' | 'POST',
  path: string,
  schema: z.ZodType<T>,
  body?: unknown,
  timeoutMs = AWAY_TIMEOUT_MS,
): Promise<T> {
  return exchange(io, { url, away: true }, method, path, schema, body, timeoutMs, AbortSignal.timeout(timeoutMs), whole)
}

/** Reads only the first line and keeps the connection open. When close is called or the command exits, the server also knows it ended. */
export async function hold<T>(
  io: Io,
  path: string,
  schema: z.ZodType<T>,
  body: unknown,
): Promise<{ first: T; close(): void }> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(new DOMException('', 'TimeoutError')), TIMEOUT_MS)
  try {
    const first = await exchange(
      io,
      connection(io),
      'POST',
      `/cli/v1${path}`,
      schema,
      body,
      TIMEOUT_MS,
      stop.signal,
      async (res) => {
        const reader = res.body!.getReader()
        const decoder = new TextDecoder()
        let text = ''
        for (;;) {
          const { done, value } = await reader.read()
          text += decoder.decode(value, { stream: !done })
          const end = text.indexOf('\n')
          if (end >= 0) {
            // Keeps draining the empty lines that follow. If they pile up, the connection stalls.
            void (async () => {
              while (!(await reader.read()).done);
            })().catch(() => {})
            return text.slice(0, end)
          }
          if (done) return text
        }
      },
    )
    return { first, close: () => stop.abort() }
  } catch (e) {
    stop.abort()
    throw e
  } finally {
    clearTimeout(timer)
  }
}

async function exchange<T>(
  io: Io,
  { url, token, away, version }: Target,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  schema: z.ZodType<T>,
  body: unknown,
  timeoutMs: number,
  signal: AbortSignal,
  read: (res: Response) => Promise<string>,
): Promise<T> {
  let status: number
  let text: string
  try {
    const res = await io.fetch(`${url}${path}`, {
      method,
      redirect: 'manual',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    status = res.status
    const latest = res.headers.get(CLI_VERSION_HEADER)
    if (version !== undefined && latest && !told.has(io)) {
      const half = halfRenamed(io)
      if (half || latest !== version) told.add(io)
      if (half) io.err('The command is now called pitter. Run krill update once more.\n')
      else if (latest !== version)
        io.err("The command on this device has a different version than Pitter on the user's Mac. Run pitter update.\n")
    }
    text = await read(res)
  } catch (e) {
    const cause = (e as Error).cause as { code?: string; syscall?: string } | undefined
    const code = cause?.code
    if (away && code && NOT_SENT.has(code) && cause.syscall !== 'read' && cause.syscall !== 'write')
      throw new CliError(code === 'ENOTFOUND' ? AWAY_SANDBOX : AWAY)
    if (code === 'ECONNREFUSED') throw new CliError(OFF)
    if (blocked(code)) throw new CliError(SANDBOX)
    if (code?.startsWith('HPE_')) throw new CliError(STRANGER)
    if ((e as Error).name === 'TimeoutError')
      throw new OutcomeUnknown(
        away
          ? `No answer within ${timeoutMs / 1000} seconds. ${AWAY}`
          : `The Pitter server did not answer within ${timeoutMs / 1000} seconds.`,
      )
    throw new OutcomeUnknown(`Could not connect to the Pitter server (${code ?? 'unknown error'}).`)
  }
  if (away) {
    // tailscale serve answers with 5xx when Pitter behind it is missing or quits midway. The request may have been handled.
    if (status >= 502 && status <= 504 && !Failure.safeParse(json(text)).success) throw new OutcomeUnknown(AWAY)
    if (status === 401) throw new CliError(REVOKED)
  }
  const data = json(text)
  const stranger = away ? AWAY : STRANGER
  if (data === undefined) throw new CliError(stranger)
  if (status >= 400) {
    const failure = Failure.safeParse(data)
    if (!failure.success) throw new CliError(stranger)
    const message = token ? failure.data.message.replaceAll(token, '<token>') : failure.data.message
    throw failure.data.code === 'outcome_unknown'
      ? new OutcomeUnknown(message)
      : new CliError(message, failure.data.code)
  }
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new OutcomeUnknown(`${method} ${path}: the Pitter server sent an unknown response.`)
  return parsed.data
}
