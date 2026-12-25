import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CLI_VERSION_HEADER, CliConnection } from '@pitter/protocol'
import * as z from 'zod'
import type { Io } from './run.js'

/** 명령이 할 일을 못 했다(종료 코드 1). 문구를 그대로 보여 준다. */
export class CliError extends Error {
  constructor(
    message: string,
    /** 서버가 준 오류 코드. */
    readonly code?: string,
  ) {
    super(message)
  }
}

/** 브라우저 공간을 지금 에이전트가 쓸 수 없다(종료 코드 3). 기다리면 된다. */
export const isWaiting = (code: string | undefined) => code === 'user_in_control' || code === 'waiting_approval'

/** 요청이 처리됐는지 모른다. 보내는 명령은 같은 요청 ID로 다시 부르게 한다. */
export class OutcomeUnknown extends CliError {}

const OFF = 'Pitter 앱이 꺼져 있다. 앱을 켠 뒤 다시 실행한다.'
// 앱이 비정상 종료해 남은 접속 정보의 포트를 다른 프로그램이 쓰는 경우.
const STRANGER = 'Pitter 앱이 꺼져 있는 것 같다(다른 프로그램이 답했다). 앱을 켠 뒤 다시 실행한다.'
const SANDBOX = '샌드박스가 Pitter 접속을 막았다. 권한을 올려 같은 명령을 다시 실행한다.'
// 다른 기기에 설치한 명령이 맥북의 Pitter에 붙을 때.
const AWAY =
  '맥북의 Pitter에 연결되지 않는다. 맥북이 깨어 있고 Pitter가 켜져 있는지, Pitter 설정에서 이 기기의 등록이 해제되지 않았는지 확인한다.'
const AWAY_SANDBOX = `${AWAY} 샌드박스 안이면 권한을 올려 같은 명령을 다시 실행한다.`
const REVOKED = '이 기기의 등록이 해제됐다. Pitter 설정에서 다시 설치한다.'
const NO_REMOTE = '이 기기의 Pitter 접속 정보가 없거나 깨졌다. Pitter 설정에서 다시 설치한다.'
/** 연결이 맺어지기 전에 나는 오류. 요청은 가지 않았다. */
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
/** Pitter 서버의 오류 모양(ApiError). */
const Failure = z.object({ code: z.string(), message: z.string() })
const TIMEOUT_MS = 10_000
/** 맥북이 잠들었으면 fetch가 10초 남짓에 연결을 포기한다. 그 답을 들을 만큼 기다린다. */
const AWAY_TIMEOUT_MS = 15_000

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | undefined)?.code
const blocked = (code: string | undefined) => code === 'EPERM' || code === 'EACCES'

type Target = { url: string; token?: string; /** 다른 기기에서 맥북으로 붙는다. */ away: boolean; version?: string }

/** 접속 정보 파일의 위치. 옛 이름(krill)의 실행 파일은 KRILL_CONNECTION으로 넘긴다. */
export const connectionFile = (io: Io) => io.env.PITTER_CONNECTION || io.env.KRILL_CONNECTION

/** 이름을 바꾸기 전의 명령이 받은 새 묶음은 본문만 바뀐다. pitter 실행 파일은 한 번 더 update해야 놓인다. */
const halfRenamed = (io: Io) => !io.env.PITTER_CONNECTION && !existsSync(join(io.home, '.local', 'bin', 'pitter'))

/** 다른 기기에 설치한 명령의 접속 정보. 실행 파일이 파일 위치를 넘긴다. Pitter 앱의 명령이면 undefined. */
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

/** 앱이 쓴 접속 정보를 읽는다. 파일 내용은 오류에 담지 않는다(토큰이 있다). */
function connection(io: Io): Target {
  const far = remote(io)
  if (far) return { ...far, away: true }
  const support = join(io.home, 'Library/Application Support')
  // 앱을 아직 업데이트하지 않았으면 옛 폴더에만 접속 정보가 있다.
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
    throw new CliError(`Pitter 접속 정보를 읽을 수 없다(${codeOf(e) ?? '알 수 없는 오류'}).`)
  }
  const parsed = CliConnection.safeParse(json(text))
  if (!parsed.success) throw new CliError('Pitter 접속 정보가 깨졌다. Pitter 앱을 다시 켠다.')
  return { ...parsed.data, away: false }
}

/** 버전이 다르다고 이미 알린 명령. 나눠 기다리는 명령은 여러 번 묻는다. */
const told = new WeakSet<Io>()

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** 명령 전용 경로를 부르고 응답 모양을 확인한다. */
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

/** 등록 전에도 되는 경로(설치 묶음, 코드 등록)를 부른다. */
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

/** 연결을 열어 둔 채 첫 줄만 읽는다. close를 부르거나 명령이 꺼지면 서버도 끝난 것을 안다. */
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
            // 뒤이어 오는 빈 줄을 계속 비운다. 쌓이면 연결이 막힌다.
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
      if (half) io.err('명령 이름이 pitter로 바뀌었다. krill update 를 한 번 더 실행한다.\n')
      else if (latest !== version) io.err('맥북의 Pitter와 이 기기의 명령 버전이 다르다. pitter update 를 실행한다.\n')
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
          ? `${timeoutMs / 1000}초 안에 답이 없다. ${AWAY}`
          : `Pitter 서버가 ${timeoutMs / 1000}초 안에 답하지 않았다.`,
      )
    throw new OutcomeUnknown(`Pitter 서버에 접속하지 못했다(${code ?? '알 수 없는 오류'}).`)
  }
  if (away) {
    // tailscale serve는 뒤의 Pitter가 없거나 도중에 꺼지면 5xx로 답한다. 처리됐을 수도 있다.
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
  if (!parsed.success) throw new OutcomeUnknown(`${method} ${path}: Pitter 서버가 모르는 응답을 보냈다.`)
  return parsed.data
}
