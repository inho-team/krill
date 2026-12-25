import { formatProgramStatus, type ProgramStatus } from '@pitter/protocol'
import type { Io } from './run.js'

type Status = Pick<ProgramStatus, 'state' | 'kind'>
export type Report = (status: Status) => void

/**
 * 오래 걸리는 일을 하는 동안 터미널에 상태를 알린다(OSC 7501). 사람이 보는 터미널일 때만 쓰고 --json이면 쓰지 않는다.
 * end: 끝났을 때의 상태. 일이 오류를 던지면 error로 알린다.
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
    // 기다리는 동안 여러 번 묻는다. 달라졌을 때만 쓴다.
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
