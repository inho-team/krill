import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const BINARY = join(root, 'out/host', process.platform, 'orca-terminal-host')
export const SHELL = '/bin/sh'
/** 결과 문자열(한글-42)이 명령 줄에는 없다. 입력 메아리를 출력으로 세지 않는다. */
export const PRINT_MARKER = "printf '한글-%s\\n' $((40+2))\n"

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function waitFor<T>(check: () => T | Promise<T>, ms = 10_000): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    try {
      return await check()
    } catch (e) {
      if (Date.now() > until) throw e
      await sleep(50)
    }
  }
}

export const testDir = () => `/tmp/krill-d0-${randomBytes(4).toString('hex')}`

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** 이 시험이 띄운 호스트만 끄고 시험 폴더를 지운다. */
export async function cleanup(dir: string): Promise<void> {
  const pidFile = join(dir, 'host.pid')
  if (existsSync(pidFile)) {
    const pid = Number(JSON.parse(readFileSync(pidFile, 'utf8')).pid)
    if (pid > 1 && isAlive(pid)) {
      process.kill(pid, 'SIGTERM')
      await waitFor(() => {
        if (isAlive(pid)) throw new Error(`호스트가 남아 있다: ${pid}`)
      })
    }
  }
  rmSync(dir, { recursive: true, force: true })
}
