import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Clients } from './clients.js'
import { startDaemon } from './daemon.js'
import { DAEMON_PORT, encodeCode } from './protocol.js'
import { ScreenSetting } from './screen-module/setting.js'

const win = process.platform === 'win32'
const USAGE = `사용법: daemon.mjs <명령> [--dir <자료 폴더>]
  serve           터미널을 맡고 krill의 연결을 받는다 [--binary] [--conpty] [--port] [--no-tailscale] [--no-terminals]
  pair            krill에 붙여 넣을 일회용 코드를 낸다(10분) [--address] [--port]
  clients         등록한 krill 목록
  revoke <id>     등록을 해제하고 연결을 끊는다
  screen <on|off|status>  화면 보기를 켜고 끄거나 상태를 본다`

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

/** 테일넷에만 같은 포트로 내보낸다. 이미 있는 다른 항목은 바꾸지 않는다. */
export async function tailscaleServe(port: number, exec: Exec = tailscale): Promise<void> {
  const target = `127.0.0.1:${port}`
  const status = JSON.parse((await exec(['serve', 'status', '--json'])) || '{}') as {
    TCP?: Record<string, { TCPForward?: string }>
  }
  const now = status.TCP?.[port]
  if (now?.TCPForward === target) return
  if (now) throw new Error(`tailscale serve의 ${port} 포트를 이미 다른 곳에 쓰고 있다`)
  await exec(['serve', '--bg', `--tcp=${port}`, `tcp://${target}`])
}

function screenCommand(setting: ScreenSetting, action: string | undefined): string {
  switch (action) {
    case 'on':
      setting.set(true)
      return '화면을 켰다. 이 컴퓨터에서 권한 창이 뜨면 허용한다'
    case 'off':
      setting.set(false)
      return '화면을 껐다. 보던 화면은 곧 끊긴다'
    case 'status': {
      const on = `화면: ${setting.get() ? '켜짐' : '꺼짐'}`
      const permission = setting.permission()
      if (!permission) return `${on}\n권한: 아직 확인한 적이 없다. 화면을 켜거나 열 때 확인한다`
      const line = (name: string, allowed: boolean) =>
        `${name}: ${allowed ? '허용됨' : `허용 안 됨. 이 컴퓨터의 시스템 설정 > 개인정보 보호 및 보안 > ${name}에서 krill Screen을 허용한다`}`
      return [
        on,
        line('화면 기록', permission.screen),
        line('손쉬운 사용', permission.input),
        '권한은 화면 앱이 마지막으로 떴을 때의 값이다. 허용한 뒤 화면을 다시 열면 바뀐다',
      ].join('\n')
    }
    default:
      throw new Error(USAGE)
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
      'no-terminals': { type: 'boolean' },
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
      const daemon = await startDaemon({
        dir,
        // 화면만 맡을 때는 터미널 호스트를 띄우지 않는다.
        ...(values['no-terminals']
          ? {}
          : { binary: values.binary ?? join(here, 'bin', win ? 'orca-terminal-host.exe' : 'orca-terminal-host') }),
        ...(conptyDllPath ? { conptyDllPath } : {}),
        port,
        log,
      })
      log(`127.0.0.1:${daemon.port}에서 연결을 받는다`)
      for (const signal of ['SIGINT', 'SIGTERM'] as const)
        process.once(signal, () => void daemon.close().then(() => process.exit(0)))
      if (!values['no-tailscale'])
        await tailscaleServe(daemon.port).catch((e: Error) =>
          log(`테일넷에 내보내지 못해 이 컴퓨터에서만 붙을 수 있다: ${e.message}`),
        )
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
    case 'screen':
      return console.log(screenCommand(new ScreenSetting(dir), positionals[1]))
    default:
      throw new Error(USAGE)
  }
}
