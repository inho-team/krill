import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import xterm from '@xterm/headless'
import { HostClient } from '../src/host/client.js'
import { hostAddress } from '../src/host/process.js'
import type { Checkpoint, SessionInfo, Shell } from '../src/index.js'

export const win = process.platform === 'win32'
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const hostBinary = join(
  root,
  'out/host',
  process.platform,
  win ? 'orca-terminal-host.exe' : 'orca-terminal-host',
)
/** The check bundle (windows-check) has no node_modules, so the path is given in an environment variable. */
export const conptyDllPath = win ? (process.env.KRILL_CONPTY_DLL ?? findConpty()) : undefined

/** global-setup bundles driver.ts here. */
export const driverFiles: { script: string; binary: string; conptyDllPath?: string } = {
  script: join(root, 'out/test/driver.mjs'),
  binary: hostBinary,
  ...(conptyDllPath ? { conptyDllPath } : {}),
}

/** Microsoft ConPTY from npm node-pty. */
function findConpty(): string {
  const base = join(dirname(createRequire(import.meta.url).resolve('node-pty/package.json')), 'third_party/conpty')
  const [version] = readdirSync(base)
  return join(base, version!, 'win10-x64/conpty.dll')
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** On Windows CI many PowerShells start at once, so the first command's result can take more than 20 seconds. */
const WAIT_MS = win ? 60_000 : 20_000

export async function waitFor<T>(check: () => T | Promise<T>, ms = WAIT_MS): Promise<T> {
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

/** Unix socket paths must be short, so the long macOS temporary folder is not used. */
export const testDir = () => join(win ? tmpdir() : '/tmp', `krill-d1-${randomBytes(4).toString('hex')}`)

export function testShell(): { file: string; args: string[] } {
  if (!win) return { file: '/bin/sh', args: [] }
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const utf8 = '[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)'
  return { file: powershell, args: ['-NoLogo', '-NoProfile', '-NoExit', '-Command', utf8] }
}

export const ENTER = win ? '\r' : '\n'
/** The result string (a+b) does not appear as is in the command line, so echoed input is not counted as output. */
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

/** Tells the host in this folder (started by the test) to end, and deletes the folder. */
export async function cleanup(dir: string): Promise<void> {
  const { endpoint, tokenPath } = hostAddress(dir)
  // If the daemon was just killed, connections are refused briefly until the host notices the drop.
  const host = await waitFor(
    () =>
      HostClient.connect({ endpoint, tokenPath, startBuffered: false, timeoutMs: 0 }).catch((e) => {
        if (['ENOENT', 'ECONNREFUSED'].includes((e as NodeJS.ErrnoException).code ?? '')) return undefined
        throw e
      }),
    5000,
  )
  if (host) {
    const { pid } = host.hello
    await host.call({ op: 'shutdown' }).catch(() => undefined)
    host.destroy()
    await waitFor(() => {
      if (isAlive(pid)) throw new Error(`The host is still running: ${pid}`)
    })
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}

export type Driver = Awaited<ReturnType<typeof spawnDriver>>

/** Starts SessionManager as a separate process (driver.ts) and controls it. Used to test forced termination. */
export async function spawnDriver(dir: string, files = driverFiles) {
  const args = [files.script, dir, files.binary, ...(files.conptyDllPath ? [files.conptyDllPath] : [])]
  const child = spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const waiting: { ok(v: string): void; fail(e: Error): void }[] = []
  let stderr = ''
  child.stderr.on('data', (d) => (stderr += d))
  child.stdin.on('error', () => undefined)
  const exited = new Promise<void>((r) => child.once('close', () => r()))
  void exited.then(() => waiting.splice(0).forEach((w) => w.fail(new Error(stderr || 'The driver ended'))))
  createInterface({ input: child.stdout }).on('line', (line) => waiting.shift()?.ok(line))
  const next = () => new Promise<string>((ok, fail) => waiting.push({ ok, fail }))
  const call = async <T>(op: string, ...params: unknown[]): Promise<T> => {
    const reply = next()
    child.stdin.write(`${JSON.stringify({ op, params })}\n`)
    const { value, error } = JSON.parse(await reply) as { value: T; error?: string }
    if (error) throw new Error(error)
    return value
  }
  await next()
  const driver = {
    create: (opts: { cwd: string; cols?: number; rows?: number; shell?: Shell }) =>
      call<SessionInfo>('create', { cols: 80, rows: 24, shell: testShell(), ...opts }),
    write: (id: string, text: string) => call<void>('write', id, text),
    resize: (id: string, cols: number, rows: number) => call<void>('resize', id, cols, rows),
    list: () => call<SessionInfo[]>('list'),
    close: (id: string) => call<void>('close', id),
    text: async (id: string) => plainText(await call<Checkpoint>('snapshot', id)),
    /** Abnormal termination. On Windows this is TerminateProcess. */
    kill: async () => {
      child.kill('SIGKILL')
      await exited
      spawnDriver.running.delete(driver)
    },
  }
  spawnDriver.running.add(driver)
  return driver
}
/** Drivers not ended yet. The check script uses this when cleaning up. */
spawnDriver.running = new Set<{ kill(): Promise<void> }>()

/** The text on screen including scrollback. Lines wrapped because of the width are joined. */
export async function plainText({ serialized, cols, rows }: Checkpoint): Promise<string> {
  const terminal = new xterm.Terminal({ cols, rows, scrollback: 5000, allowProposedApi: true })
  await new Promise<void>((r) => terminal.write(serialized, r))
  const buffer = terminal.buffer.active
  let text = ''
  for (let y = 0; y < buffer.length; y++) {
    const line = buffer.getLine(y)!
    if (y > 0 && !line.isWrapped) text += '\n'
    text += line.translateToString(!buffer.getLine(y + 1)?.isWrapped)
  }
  return text.trimEnd()
}
