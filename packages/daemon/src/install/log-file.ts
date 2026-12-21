import { appendFileSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'

const MAX_BYTES = 1024 * 1024

/** 1MB를 넘기 전에 `.1`로 넘기고 새로 쓴다. 기록하지 못해도 하던 일은 계속한다. 사용자 폴더는 `~`로 적는다. */
export function logFile(path: string, home = homedir()): (text: string | Buffer) => void {
  const pattern = homePattern(home)
  let size = 0
  try {
    size = statSync(path).size
  } catch {
    // 아직 없다.
  }
  return (text) => {
    const raw = Buffer.from(text)
    const bytes = pattern ? Buffer.from(raw.toString('latin1').replace(pattern, '~'), 'latin1') : raw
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

/**
 * 사용자 폴더를 적는 여러 모양(대소문자, JSON의 `\\`, file: 주소의 % 인코딩)에 모두 맞는 식.
 * 글자 중간에서 끊긴 조각도 그대로 두려고 바이트마다 한 글자(latin1)로 본다.
 */
function homePattern(home: string): RegExp | undefined {
  const names = home.replace(/[\\/]+$/, '').split(/[\\/]+/)
  if (names.length < 2) return undefined
  const byte = (b: number) => {
    const hex = b.toString(16).padStart(2, '0')
    return `(?:\\x${hex}|%${hex})`
  }
  return new RegExp(names.map((n) => [...Buffer.from(n)].map(byte).join('')).join('(?:\\\\{1,2}|/)'), 'gi')
}
