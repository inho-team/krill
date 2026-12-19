import { appendFileSync, renameSync, statSync } from 'node:fs'

const MAX_BYTES = 1024 * 1024

/** 1MB를 넘기 전에 `.1`로 넘기고 새로 쓴다. 기록하지 못해도 하던 일은 계속한다. */
export function logFile(path: string): (text: string | Buffer) => void {
  let size = 0
  try {
    size = statSync(path).size
  } catch {
    // 아직 없다.
  }
  return (text) => {
    const bytes = Buffer.from(text)
    try {
      if (size > 0 && size + bytes.length > MAX_BYTES) {
        renameSync(path, `${path}.1`)
        size = 0
      }
      appendFileSync(path, bytes, { mode: 0o600 })
      size += bytes.length
    } catch {
      // 디스크가 차도 데몬은 돌아야 한다.
    }
  }
}
