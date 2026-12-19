import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Clients } from './clients.js'
import { startDaemon } from './daemon.js'
import { DAEMON_PORT, encodeCode } from './protocol.js'

const win = process.platform === 'win32'
const USAGE = `사용법: daemon.mjs <명령> [--dir <자료 폴더>]
  serve           터미널을 맡고 krill의 연결을 받는다 [--binary] [--conpty] [--port] [--no-tailscale]
  pair            krill에 붙여 넣을 일회용 코드를 낸다(10분) [--address] [--port]
  clients         등록한 krill 목록
  revoke <id>     등록을 해제하고 연결을 끊는다`

type Exec = (args: string[]) => Promise<string>

const tailscale: Exec = (args) =>
  new Promise((ok, fail) =>
    execFile(
      win ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe') : 'tailscale',
      args,
      { timeout: 15_000, windowsHide: true },
      (e, stdout, stderr) => (e ? fail(new Error(`tailscale ${args[0]}: ${stderr.trim() || e.message}`)) : ok(stdout)),
    ),
  )

/** 사람이 고쳐야 한다. 다시 시도해도 같다. */
class PortTaken extends Error {}
const SERVE_RETRY_MS = [5000, 15_000, 60_000]

/** 테일넷에만 같은 포트로 내보낸다. 이미 있는 다른 항목은 바꾸지 않는다. */
export async function tailscaleServe(port: number, exec: Exec = tailscale): Promise<void> {
  const target = `127.0.0.1:${port}`
  const status = JSON.parse((await exec(['serve', 'status', '--json'])) || '{}') as {
    TCP?: Record<string, { TCPForward?: string }>
  }
  const now = status.TCP?.[port]
  if (now?.TCPForward === target) return
  if (now) throw new PortTaken(`tailscale serve의 ${port} 포트를 이미 다른 곳에 쓰고 있다`)
  await exec(['serve', '--bg', `--tcp=${port}`, `tcp://${target}`])
}

/** 로그인 직후에는 Tailscale이 데몬보다 늦게 켜지므로 될 때까지 다시 시도한다. */
export async function keepServing(
  port: number,
  log: (line: string) => void,
  exec: Exec = tailscale,
  retryMs = SERVE_RETRY_MS,
): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await tailscaleServe(port, exec)
      if (i > 0) log('테일넷에 내보냈다')
      return
    } catch (e) {
      if (i === 0) log(`테일넷에 내보내지 못해 이 컴퓨터에서만 붙을 수 있다: ${(e as Error).message}`)
      if (e instanceof PortTaken) return
      await new Promise((r) => setTimeout(r, retryMs[Math.min(i, retryMs.length - 1)]))
    }
  }
}

export async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      binary: { type: 'string' },
      conpty: { type: 'string' },
      port: { type: 'string' },
      address: { type: 'string' },
      'no-tailscale': { type: 'boolean' },
    },
  })
  const here = dirname(fileURLToPath(import.meta.url))
  const dir = values.dir ?? join(process.env.LOCALAPPDATA ?? join(homedir(), '.local/share'), 'krill', 'daemon-data')
  const port = values.port === undefined ? DAEMON_PORT : Number(values.port)
  const [command, id] = positionals
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const clients = new Clients(dir)

  switch (command) {
    case 'serve': {
      const conptyDllPath = values.conpty ?? (win ? join(here, 'bin', 'conpty', 'conpty.dll') : undefined)
      const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`)
      let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined
      const stop = () => void Promise.resolve(daemon?.close()).then(() => process.exit(0))
      for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, stop)
      if (process.send) {
        // launcher가 띄웠다. launcher가 사라지면 기록을 받을 곳도 없으므로 스스로 닫는다.
        process.on('message', (m) => (m as { type?: unknown } | null)?.type === 'stop' && stop())
        process.once('disconnect', stop)
        for (const s of [process.stdout, process.stderr]) s.on('error', () => undefined)
      }
      daemon = await startDaemon({
        dir,
        binary: values.binary ?? join(here, 'bin', win ? 'orca-terminal-host.exe' : 'orca-terminal-host'),
        ...(conptyDllPath ? { conptyDllPath } : {}),
        port,
        log,
        // launcher는 <설치 폴더>\\app\\<버전>\\daemon.mjs를 띄운다.
        ...(process.send ? { install: { root: dirname(dirname(here)), app: basename(here) } } : {}),
      })
      log(`127.0.0.1:${daemon.port}에서 연결을 받는다`)
      process.send?.({ type: 'ready' })
      if (!values['no-tailscale']) await keepServing(daemon.port, log)
      return
    }
    case 'pair': {
      const address = values.address ?? (await tailscale(['ip', '-4'])).trim().split(/\s+/)[0]!
      return console.log(encodeCode({ address, port, secret: clients.createCode() }))
    }
    case 'clients':
      for (const c of clients.list()) console.log(`${c.id}  ${c.createdAt}`)
      return
    case 'revoke':
      if (!id || !clients.revoke(id)) throw new Error('등록한 적이 없는 id다. clients 명령으로 확인한다')
      return console.log('해제했다')
    default:
      throw new Error(USAGE)
  }
}
