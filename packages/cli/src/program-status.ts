import { formatProgramStatus, type ProgramStatus } from '@pitter/protocol'
import type { Io } from './run.js'

type Status = Pick<ProgramStatus, 'state' | 'kind'>
export type Report = (status: Status) => void

/**
 * Tells the terminal the status during long work (OSC 7501). Only used in a terminal that a person watches, and not with --json.
 * end: the status when finished. If the work throws an error, it reports error.
 */
export async function reporting<T>(
  io: Io,
  asJson: boolean | undefined,
  work: (report: Report) => Promise<T>,
  end: (result: T) => Status = () => ({ state: 'done' }),
): Promise<T> {
  let last = ''
  const report: Report = (status) => {
    if (!io.tty || asJson) return
    const signal = formatProgramStatus({ ...status, app: 'pitter' })
    // Asks several times while waiting. Writes only when it changed.
    if (signal !== last) io.err(signal)
    last = signal
  }
  report({ state: 'working' })
  try {
    const result = await work(report)
    report(end(result))
    return result
  } catch (e) {
    report({ state: 'error' })
    throw e
  }
}
