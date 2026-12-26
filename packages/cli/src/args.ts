import { readFileSync } from 'node:fs'
import { parseArgs, type ParseArgsConfig } from 'node:util'
import * as z from 'zod'
import { CliError } from './client.js'
import type { Io } from './run.js'

export { flat, noControl } from '@pitter/protocol'

/** 잘못된 사용법(종료 코드 2). */
export class UsageError extends Error {}
/** --help를 받았다(종료 코드 0). */
export class HelpAsked extends Error {}

/** 옵션과 위치 인자를 읽는다. 위치 인자 수가 count부터 max까지가 아니면 사용법 오류. */
export function args<T extends NonNullable<ParseArgsConfig['options']>>(
  argv: string[],
  options: T,
  count: number,
  max = count,
) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: { ...options, help: { type: 'boolean', short: 'h' } as const },
      allowPositionals: true,
      strict: true,
    })
  } catch (e) {
    throw new UsageError((e as Error).message)
  }
  if ((parsed.values as { help?: boolean }).help) throw new HelpAsked()
  const given = parsed.positionals.length
  if (given < count || given > max) throw new UsageError('인자 수가 맞지 않다.')
  return parsed
}

/** 빈 셸 변수를 넘긴 조건이 '전체'로 읽히지 않게 한다. */
export function filled(name: string, value: string | undefined): string | undefined {
  if (value !== undefined && !value.trim()) throw new UsageError(`--${name} 값이 비어 있다.`)
  return value
}

export function required(name: string, value: string | undefined): string {
  const v = filled(name, value)
  if (v === undefined) throw new UsageError(`--${name}가 필요하다.`)
  return v
}

export function integer(name: string, value: string | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback
  const n = /^\d+$/.test(value) ? Number(value) : 0
  if (n < 1 || n > max) throw new UsageError(`--${name}는 1부터 ${max}까지의 정수다.`)
  return n
}

export function requestId(s: string): string {
  if (!z.uuid().safeParse(s).success) throw new UsageError(`요청 ID가 아니다: ${s}`)
  return s
}

export const json = { type: 'boolean' } as const
export const text = { type: 'string' } as const

/** 본문을 파일이나 표준 입력(-)에서 읽는다. 빠진 본문을 성공으로 넘기지 않는다. */
export async function bodyText(path: string, io: Io, empty: string): Promise<string> {
  let body: string
  try {
    body = path === '-' ? await io.stdin() : readFileSync(path, 'utf8')
  } catch (e) {
    throw new CliError(`본문 파일을 읽을 수 없다: ${path}(${(e as NodeJS.ErrnoException).code})`)
  }
  if (!body.trim()) throw new CliError(empty)
  return body
}
