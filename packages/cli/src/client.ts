import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CliConnection } from '@krill/protocol'
import type * as z from 'zod'
import type { Io } from './run.js'

/** 명령이 할 일을 못 했다(종료 코드 1). 문구를 그대로 보여 준다. */
export class CliError extends Error {}

const OFF = 'krill 앱이 꺼져 있다. 앱을 켠 뒤 다시 실행한다.'
const SANDBOX = '샌드박스가 krill 접속을 막았다. 권한을 올려 같은 명령을 다시 실행한다.'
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
): Promise<T> {
  const { url, token } = connection(io)
  let status: number
  let text: string
  try {
    const res = await io.fetch(`${url}/cli/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    status = res.status
    text = await res.text()
  } catch (e) {
    const code = codeOf((e as Error).cause)
    if (code === 'ECONNREFUSED') throw new CliError(OFF)
    if (blocked(code)) throw new CliError(SANDBOX)
    if ((e as Error).name === 'TimeoutError') throw new CliError('krill 서버가 10초 안에 답하지 않았다.')
    throw new CliError(`krill 서버에 접속하지 못했다(${code ?? '알 수 없는 오류'}).`)
  }
  const data = json(text)
  if (status >= 400) {
    const message = (data as { message?: unknown } | undefined)?.message
    const shown = typeof message === 'string' ? message.replaceAll(token, '<token>') : 'krill 서버 오류'
    throw new CliError(typeof message === 'string' ? shown : `${shown}(${status}).`)
  }
  const parsed = schema.safeParse(data)
  if (!parsed.success) throw new CliError(`${method} ${path}: krill 서버가 모르는 응답을 보냈다.`)
  return parsed.data
}
