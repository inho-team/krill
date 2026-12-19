import { parseArgs, type ParseArgsConfig } from 'node:util'

/** 잘못된 사용법(종료 코드 2). */
export class UsageError extends Error {}
/** --help를 받았다(종료 코드 0). */
export class HelpAsked extends Error {}

// 제어 문자와 글자 방향을 바꾸는 문자. 화면을 지우거나 글자 순서를 속일 수 있다.
const UNSAFE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

/** 여러 줄 글의 한 줄. */
export const noControl = (s: string) => s.replace(UNSAFE, '')

/** 한 줄 값. 다른 줄이나 칸(공백 둘)을 흉내 내지 못하게 공백을 접는다. */
export const flat = (s: string) => s.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim()

/** 옵션과 위치 인자를 읽는다. 위치 인자 수가 다르면 사용법 오류. */
export function args<T extends NonNullable<ParseArgsConfig['options']>>(argv: string[], options: T, count: number) {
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
  if (parsed.positionals.length !== count) throw new UsageError('인자 수가 맞지 않다.')
  return parsed
}

/** 빈 셸 변수를 넘긴 조건이 '전체'로 읽히지 않게 한다. */
export function filled(name: string, value: string | undefined): string | undefined {
  if (value !== undefined && !value.trim()) throw new UsageError(`--${name} 값이 비어 있다.`)
  return value
}

export const json = { type: 'boolean' } as const
export const text = { type: 'string' } as const
