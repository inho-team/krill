import { execFile } from 'node:child_process'
import { join } from 'node:path'

export type Shell = { file: string; args: string[] }

const PROBE_TIMEOUT_MS = 10_000
const UTF8 = '[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)'
const system32 = (...path: string[]) => `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\${path.join('\\')}`

/** Windows 기본 셸. 설치돼 있어도 실행되지 않을 수 있어(스토어 별칭 등) 실제로 돌려 보고 고른다. */
export async function pickShell(canRun: (file: string) => Promise<boolean>): Promise<Shell> {
  for (const file of ['pwsh.exe', system32('WindowsPowerShell', 'v1.0', 'powershell.exe')]) {
    // 사용자 프로필을 읽은 다음에 -Command가 돈다.
    if (await canRun(file)) return { file, args: ['-NoLogo', '-NoExit', '-Command', UTF8] }
  }
  return { file: system32('cmd.exe'), args: ['/k', 'chcp 65001>nul'] }
}

const canRun = (file: string) =>
  new Promise<boolean>((r) =>
    execFile(
      file,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'exit 0'],
      { windowsHide: true, timeout: PROBE_TIMEOUT_MS },
      (e) => r(!e),
    ),
  )

let picked: Promise<Shell> | undefined

/** 이 기기의 기본 셸. macOS에서는 개발·시험에만 쓴다. */
export function defaultShell(): Promise<Shell> {
  if (process.platform !== 'win32') return Promise.resolve({ file: process.env.SHELL ?? join('/bin', 'sh'), args: [] })
  return (picked ??= pickShell(canRun))
}
