import * as z from 'zod'

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

/** seq는 한 기록 안에서 1씩 커진다. from은 남긴 곳(앱, 태그, 파일)이다. */
export type LogLine = { seq: number; at: string; level: LogLevel; from?: string; text: string }

/**
 * 어디의 로그인가. app은 Pitter 자신, device는 이 컴퓨터의 시뮬레이터·에뮬레이터, page는 내 브라우저 탭이다.
 * system: iOS에서 직접 설치한 앱뿐 아니라 시스템 로그까지 본다.
 */
export const LogSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('app') }).strict(),
  z.object({ kind: z.literal('device'), deviceId: z.string().min(1), system: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal('page'), pageId: z.string().min(1) }).strict(),
])
export type LogSource = z.infer<typeof LogSource>

/** 받은 기록(log)과 마지막 줄(after)을 주면 그 뒤만 온다. 기록이 바뀌었으면 처음부터 온다. */
export const LogRequest = z
  .object({ source: LogSource, log: z.string().optional(), after: z.number().int().min(0).optional() })
  .strict()
export type LogRequest = z.infer<typeof LogRequest>
/** log가 물은 것과 다르면 화면의 줄을 버리고 lines로 바꾼다. */
export type LogChunk = { log: string; lines: LogLine[] }
