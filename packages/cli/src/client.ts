import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CliConnection } from '@krill/protocol'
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

const OFF = 'krill 앱이 꺼져 있다. 앱을 켠 뒤 다시 실행한다.'
// 앱이 비정상 종료해 남은 접속 정보의 포트를 다른 프로그램이 쓰는 경우.
const STRANGER = 'krill 앱이 꺼져 있는 것 같다(다른 프로그램이 답했다). 앱을 켠 뒤 다시 실행한다.'
const SANDBOX = '샌드박스가 krill 접속을 막았다. 권한을 올려 같은 명령을 다시 실행한다.'
/** krill 서버의 오류 모양(ApiError). */
const Failure = z.object({ code: z.string(), message: z.string() })
const TIMEOUT_MS = 10_000

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | undefined)?.code
const blocked = (code: string | undefined) => code === 'EPERM' || code === 'EACCES'

/** 앱이 쓴 접속 정보를 읽는다. 파일 내용은 오류에 담지 않는다(토큰이 있다). */
function connection(io: Io): CliConnection {
  const dir = io.env.KRILL_USER_DATA || join(io.home, 'Library/Application Support/krill')
  let text: string
  try {
    text = readFileSync(join(dir, 'cli.json'), 'utf8')
  } catch (e) {
    if (codeOf(e) === 'ENOENT') throw new CliError(OFF)
    if (blocked(codeOf(e))) throw new CliError(SANDBOX)
    throw new CliError(`krill 접속 정보를 읽을 수 없다(${codeOf(e) ?? '알 수 없는 오류'}).`)
  }
  const parsed = CliConnection.safeParse(json(text))
  if (!parsed.success) throw new CliError('krill 접속 정보가 깨졌다. krill 앱을 다시 켠다.')
  return parsed.data
}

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
  timeoutMs = TIMEOUT_MS,
): Promise<T> {
  return exchange(io, method, path, schema, body, timeoutMs, AbortSignal.timeout(timeoutMs), (res) => res.text())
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
    const first = await exchange(io, 'POST', path, schema, body, TIMEOUT_MS, stop.signal, async (res) => {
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
    })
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
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  schema: z.ZodType<T>,
  body: unknown,
  timeoutMs: number,
  signal: AbortSignal,
  read: (res: Response) => Promise<string>,
): Promise<T> {
  const { url, token } = connection(io)
  let status: number
  let text: string
  try {
    const res = await io.fetch(`${url}/cli/v1${path}`, {
      method,
      redirect: 'manual',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    status = res.status
    text = await read(res)
  } catch (e) {
    const code = codeOf((e as Error).cause)
    if (code === 'ECONNREFUSED') throw new CliError(OFF)
    if (blocked(code)) throw new CliError(SANDBOX)
    if (code?.startsWith('HPE_')) throw new CliError(STRANGER)
    if ((e as Error).name === 'TimeoutError')
      throw new OutcomeUnknown(`krill 서버가 ${timeoutMs / 1000}초 안에 답하지 않았다.`)
    throw new OutcomeUnknown(`krill 서버에 접속하지 못했다(${code ?? '알 수 없는 오류'}).`)
  }
  const data = json(text)
  if (data === undefined) throw new CliError(STRANGER)
  if (status >= 400) {
    const failure = Failure.safeParse(data)
    if (!failure.success) throw new CliError(STRANGER)
    const message = failure.data.message.replaceAll(token, '<token>')
    throw failure.data.code === 'outcome_unknown'
      ? new OutcomeUnknown(message)
      : new CliError(message, failure.data.code)
  }
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new OutcomeUnknown(`${method} ${path}: krill 서버가 모르는 응답을 보냈다.`)
  return parsed.data
}
