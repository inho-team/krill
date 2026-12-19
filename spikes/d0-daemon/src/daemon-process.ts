import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Session } from './session-store.js'

export type DaemonFiles = { script: string; binary: string; conptyDllPath?: string }
export type Shell = { file: string; args: string[]; cwd: string }
export type Daemon = Awaited<ReturnType<typeof spawnDaemon>>

/** 데몬을 별도 프로세스로 띄우고 stdin·stdout으로 명령을 주고받는다. */
export async function spawnDaemon(dir: string, files: DaemonFiles, detached = false) {
  const child = spawn(
    process.execPath,
    [files.script, dir, files.binary, ...(files.conptyDllPath ? [files.conptyDllPath] : [])],
    { stdio: ['pipe', 'pipe', detached ? 'ignore' : 'pipe'], detached, windowsHide: true },
  )
  const waiting: { ok(v: any): void; fail(e: Error): void }[] = []
  let stderr = ''
  child.stderr?.on('data', (d) => (stderr += d))
  child.stdin!.on('error', () => undefined)
  const exited = new Promise<void>((r) => child.once('close', () => r()))
  void exited.then(() => waiting.splice(0).forEach((w) => w.fail(new Error(stderr || '데몬이 끝났다'))))
  createInterface({ input: child.stdout! }).on('line', (line) => waiting.shift()?.ok(JSON.parse(line)))
  const next = () => new Promise<any>((ok, fail) => waiting.push({ ok, fail }))
  const call = async (command: object) => {
    const reply = next()
    child.stdin!.write(`${JSON.stringify(command)}\n`)
    const { ok, value, error } = await reply
    if (!ok) throw new Error(error)
    return value
  }
  const ready: { pid: number; hostPid: number } = await next()
  return {
    ...ready,
    create: (shell: Shell): Promise<Session> => call({ op: 'create', ...shell }),
    write: (id: string, text: string): Promise<void> => call({ op: 'write', id, text }),
    screen: (id: string): Promise<string> => call({ op: 'screen', id }),
    list: (): Promise<Session[]> => call({ op: 'list' }),
    close: (id: string): Promise<void> => call({ op: 'close', id }),
    jobPids: (id: string): Promise<number[]> => call({ op: 'jobPids', id }),
    shutdown: async () => {
      await call({ op: 'shutdown' }).catch(() => undefined)
      await exited
    },
    /** 비정상 종료. Windows에서는 TerminateProcess다. */
    kill: async () => {
      child.kill('SIGKILL')
      await exited
    },
  }
}
