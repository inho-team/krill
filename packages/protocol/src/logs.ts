import * as z from 'zod'

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

/** seq goes up by 1 within one log. from is where it was written (app, tag or file). */
export type LogLine = { seq: number; at: string; level: LogLevel; from?: string; text: string }

/**
 * Whose log it is. app is Pitter itself, device is a simulator or emulator on this computer, and page is a tab in my browser.
 * system: on iOS, shows system logs too, not only those of directly installed apps.
 */
export const LogSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('app') }).strict(),
  z.object({ kind: z.literal('device'), deviceId: z.string().min(1), system: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal('page'), pageId: z.string().min(1) }).strict(),
])
export type LogSource = z.infer<typeof LogSource>

/** Given the received log (log) and the last line (after), only what follows is sent. If the log changed, it is sent from the start. */
export const LogRequest = z
  .object({ source: LogSource, log: z.string().optional(), after: z.number().int().min(0).optional() })
  .strict()
export type LogRequest = z.infer<typeof LogRequest>
/** If log differs from the one asked for, the lines on screen are dropped and replaced with lines. */
export type LogChunk = { log: string; lines: LogLine[] }
