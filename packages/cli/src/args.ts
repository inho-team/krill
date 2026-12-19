import { parseArgs, type ParseArgsConfig } from 'node:util'

/** 잘못된 사용법(종료 코드 2). */
export class UsageError extends Error {}
/** --help를 받았다(종료 코드 0). */
export class HelpAsked extends Error {}

/** 제어 문자. 터미널 화면을 지우거나 옮기지 못하게 지운다. */
export const noControl = (s: string) => s.replace(/\p{Cc}/gu, '')

/** 한 줄 값. 줄바꿈으로 다른 줄을 흉내 내지 못하게 공백을 접는다. */
export const flat = (s: string) => noControl(s.replace(/\s+/g, ' '))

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

export const json = { type: 'boolean' } as const
export const text = { type: 'string' } as const
