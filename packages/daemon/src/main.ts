import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Clients } from './clients.js'
import { startDaemon } from './daemon.js'
import { readCurrent } from './install/current.js'
import { HOST_SHA256 } from './install/host-sha256.js'
import { install, openTerminals, uninstall, type Exec } from './install/install.js'
import { askLauncher } from './install/launcher-status.js'
import { DAEMON_PORT, encodeCode } from './protocol.js'

const win = process.platform === 'win32'
const USAGE = `사용법: daemon.mjs <명령> [--dir <자료 폴더>]
  serve           터미널을 맡고 krill의 연결을 받는다 [--binary] [--conpty] [--port] [--no-tailscale]
  pair            krill에 붙여 넣을 일회용 코드를 낸다(10분) [--address] [--port]
  clients         등록한 krill 목록
  revoke <id>     등록을 해제하고 연결을 끊는다
  install         푼 설치 묶음에서 실행한다. 로그인할 때 켜지게 하고 바로 켠다
  uninstall       데몬을 끝내고 지운다 [--yes 열린 터미널도 끝냄] [--data 등록과 기록도 지움]
  status          켜져 있는지, 어느 버전인지 본다`

/** 이름만 오류에 남긴다. 인자에는 사용자 폴더가 들어 있다. */
const program =
  (file: string, name: string): Exec =>
  (args) =>
    new Promise((ok, fail) =>
      execFile(file, args, { timeout: 15_000, windowsHide: true }, (e, stdout, stderr) =>
        e ? fail(new Error(`${name} ${args[0]}: ${stderr.trim() || e.message}`)) : ok(stdout),
      ),
    )
const tailscale = program(
  win ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe') : 'tailscale',
  'tailscale',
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
      yes: { type: 'boolean' },
      data: { type: 'boolean' },
    },
  })
  const here = dirname(fileURLToPath(import.meta.url))
  const base = join(process.env.LOCALAPPDATA ?? join(homedir(), '.local/share'), 'krill')
  const dir = values.dir ?? join(base, 'daemon-data')
  const port = values.port === undefined ? DAEMON_PORT : Number(values.port)
  const [command, id] = positionals
  if (command === 'install' || command === 'uninstall' || command === 'status')
    return await manage(command, here, base, values)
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

/** 설치한 데몬을 다룬다. 자료 폴더는 늘 기본 위치다. */
async function manage(
  command: 'install' | 'uninstall' | 'status',
  here: string,
  base: string,
  flags: { yes?: boolean; data?: boolean },
): Promise<void> {
  const root = join(base, 'daemon')
  const dataDir = join(base, 'daemon-data')
  if (command === 'status') {
    const launcher = await askLauncher(root)
    console.log(launcher ? (launcher.ready ? '켜져 있다' : '켜는 중이거나 켜지지 않는다') : '꺼져 있다')
    const current = readCurrent(root)
    console.log(current ? `버전 ${current.app} (runtime ${current.runtime})` : '설치하지 않았다')
    return console.log(`열린 터미널 ${openTerminals(dataDir)}개`)
  }
  if (!win) throw new Error('설치는 Windows에서만 된다')
  const system32 = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const common = {
    root,
    dataDir,
    schtasks: program(join(system32, 'schtasks.exe'), 'schtasks'),
    log: (line: string) => console.log(line),
  }
  if (command === 'uninstall') {
    await uninstall({ ...common, ...flags, tailscale })
    return console.log('제거했다')
  }
  const { USERDOMAIN, USERNAME } = process.env
  if (!USERDOMAIN || !USERNAME) throw new Error('로그인한 사용자를 알 수 없다')
  await install({
    ...common,
    pack: here,
    hostSha256: HOST_SHA256,
    userId: `${USERDOMAIN}\\${USERNAME}`,
    conhost: join(system32, 'conhost.exe'),
  })
  console.log(`설치했고 켜져 있다. 로그인할 때마다 저절로 켜진다.
처음이면 아래 명령으로 등록 코드를 만들어 krill의 설정 > 기기에 붙여 넣는다.
  .\\node.exe daemon.mjs pair`)
}
