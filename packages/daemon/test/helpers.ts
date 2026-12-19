import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HostClient } from '../src/host/client.js'
import { hostAddress } from '../src/host/process.js'

export const win = process.platform === 'win32'
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const hostBinary = join(
  root,
  'out/host',
  process.platform,
  win ? 'orca-terminal-host.exe' : 'orca-terminal-host',
)
export const conptyDllPath = win ? findConpty() : undefined

/** npm node-pty에 든 Microsoft ConPTY. */
function findConpty(): string {
  const base = join(dirname(createRequire(import.meta.url).resolve('node-pty/package.json')), 'third_party/conpty')
  const [version] = readdirSync(base)
  return join(base, version!, 'win10-x64/conpty.dll')
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function waitFor<T>(check: () => T | Promise<T>, ms = 20_000): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    try {
      return await check()
    } catch (e) {
      if (Date.now() > until) throw e
      await sleep(30)
    }
  }
}

/** Unix 소켓 경로는 짧아야 해서 macOS의 긴 임시 폴더를 쓰지 않는다. */
export const testDir = () => join(win ? tmpdir() : '/tmp', `krill-d1-${randomBytes(4).toString('hex')}`)

export function testShell(): { file: string; args: string[] } {
  if (!win) return { file: '/bin/sh', args: [] }
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const utf8 = '[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)'
  return { file: powershell, args: ['-NoLogo', '-NoProfile', '-NoExit', '-Command', utf8] }
}

export const ENTER = win ? '\r' : '\n'
/** 결과 문자열(a+b)이 명령 줄에는 그대로 없다. 입력 메아리를 출력으로 세지 않는다. */
export const printLine = (a: string, b: string) =>
  (win ? `Write-Output ('${a}'+'${b}')` : `printf '%s%s\\n' '${a}' '${b}'`) + ENTER

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** 이 폴더의 호스트(시험이 띄운 것)에 끝내라고 알리고 폴더를 지운다. */
export async function cleanup(dir: string): Promise<void> {
  const { endpoint, tokenPath } = hostAddress(dir)
  const host = await HostClient.connect({ endpoint, tokenPath, startBuffered: false, timeoutMs: 0 }).catch((e) => {
    if (['ENOENT', 'ECONNREFUSED'].includes((e as NodeJS.ErrnoException).code ?? '')) return undefined
    throw e
  })
  if (host) {
    const { pid } = host.hello
    await host.call({ op: 'shutdown' }).catch(() => undefined)
    host.destroy()
    await waitFor(() => {
      if (isAlive(pid)) throw new Error(`호스트가 남아 있다: ${pid}`)
    })
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}
