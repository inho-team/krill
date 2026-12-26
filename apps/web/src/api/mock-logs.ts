import type { LogLine, LogSource } from '@pitter/protocol'
import type { PitterClient } from './client.js'

const line = (seq: number, level: LogLine['level'], from: string | undefined, text: string): LogLine => ({
  seq,
  at: `09:41:${String(seq % 60).padStart(2, '0')}.120`,
  level,
  ...(from ? { from } : {}),
  text,
})
const samples: Record<LogSource['kind'], LogLine[]> = {
  app: [
    line(1, 'info', undefined, 'Connected to devices: 3'),
    line(2, 'info', undefined, 'Could not read usage: no response from the device'),
  ],
  device: [
    line(1, 'debug', 'Runner', 'Loading bundle from cache'),
    line(2, 'info', 'Runner', 'Signed in, opening the home screen'),
    line(3, 'warn', 'Runner', 'Image cache is almost full (92%)'),
    line(4, 'error', 'Runner', 'Unhandled error: network request failed\n  at fetchProfile (profile.ts:42)'),
  ],
  page: [line(1, 'warn', 'app.js:12', 'Deprecated API')],
}
/** Sample for the log tab. */
export const mockLogs = (): PitterClient['logs'] => ({
  read: async ({ source, log, after }) => {
    const id = JSON.stringify(source)
    return { log: id, lines: samples[source.kind].filter((l) => log !== id || l.seq > (after ?? 0)) }
  },
})
