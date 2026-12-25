import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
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
import { installMac, uninstallMac } from './install/mac.js'
import { buildOf, DAEMON_PORT, encodeCode } from './protocol.js'
import {
  macLauncher,
  RESET_COMMANDS,
  SCREEN_PERMISSION,
  SCREEN_PERMISSION_PLACE,
  type Exec as RunFile,
} from './screen-module/launcher-mac.js'
import { ScreenSetting } from './screen-module/setting.js'

const win = process.platform === 'win32'
const mac = process.platform === 'darwin'
const USAGE = `사용법: daemon.mjs <명령> [--dir <자료 폴더>]
  serve           터미널을 맡고 Pitter의 연결을 받는다 [--binary] [--conpty] [--port] [--no-tailscale] [--no-terminals]
  pair            Pitter에 붙여 넣을 일회용 코드를 낸다(10분) [--address] [--port]
  clients         등록한 Pitter 목록
  revoke <id>     등록을 해제하고 연결을 끊는다
  screen <on|off|status>  화면 보기를 켜고 끄거나 상태를 본다
  install         푼 설치 묶음에서 실행한다. 로그인할 때 켜지게 하고 바로 켠다
  uninstall       데몬을 끝내고 지운다 [--yes 열린 터미널도 끝냄] [--data 등록과 기록도 지움(Windows)]
  status          켜져 있는지, 어느 버전인지 본다`

/** 이름만 오류에 남긴다. 인자에는 사용자 폴더가 들어 있다. */
const program =
  (file: string, name: string, env?: NodeJS.ProcessEnv): Exec =>
  (args) =>
    new Promise((ok, fail) =>
      execFile(file, args, { timeout: 15_000, windowsHide: true, ...(env ? { env } : {}) }, (e, stdout, stderr) =>
        e
          ? fail(Object.assign(new Error(`${name} ${args[0]}: ${stderr.trim() || e.message}`), { code: e.code }))
          : ok(stdout),
      ),
    )

/** 맥에서는 명령을 따로 설치하지 않았어도 앱에 든 것을 쓴다. */
export function tailscaleCli(platform: NodeJS.Platform = process.platform, exists = existsSync): string {
  if (platform === 'win32') return join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe')
  const bundled = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
  return platform === 'darwin' && exists(bundled) ? bundled : 'tailscale'
}
// 앱과 명령이 실행 파일 하나다. launchd에서 불러도 앱이 아니라 명령으로 돌게 알린다.
const tailscale = program(tailscaleCli(), 'tailscale', mac ? { ...process.env, TAILSCALE_BE_CLI: '1' } : undefined)
const runFile: RunFile = (file, args) => (file === 'tailscale' ? tailscale(args) : program(file, file)(args))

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

export function screenCommand(
  setting: ScreenSetting,
  action: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string {
  switch (action) {
    case 'on':
      if (platform !== 'darwin') throw new Error('이 기기는 아직 화면 보기를 지원하지 않는다. macOS에서만 된다')
      setting.set(true)
      return `화면을 켰다. 이 컴퓨터에서 권한 창이 뜨면 허용한다
켜 둔 동안 Pitter에 들어온 사람은 이 컴퓨터를 앞에 앉은 것처럼 쓸 수 있다`
    case 'off':
      setting.set(false)
      return '화면을 껐다. 보던 화면은 곧 끊긴다'
    case 'status': {
      const on = `화면: ${setting.get() ? '켜짐' : '꺼짐'}`
      const permission = setting.permission()
      if (!permission) return `${on}\n권한: 아직 확인한 적이 없다. 화면을 켜거나 열 때 확인한다`
      const line = (name: string, allowed: boolean, where = name) =>
        `${name}: ${allowed ? '허용됨' : `허용 안 됨. 이 컴퓨터의 시스템 설정 > 개인정보 보호 및 보안 > ${where}에서 krill Screen을 허용한다`}`
      return [
        on,
        line(SCREEN_PERMISSION, permission.screen, SCREEN_PERMISSION_PLACE),
        line('손쉬운 사용', permission.input),
        '권한은 화면 앱이 마지막으로 떴을 때의 값이다. 허용한 뒤 화면을 다시 열면 바뀐다',
        ...(permission.screen && permission.input
          ? []
          : [
              `설정에 krill Screen이 없으면 screen off를 하고 몇 초 뒤 screen on을 해서 권한 창을 띄운다
켜져 있는데도 허용 안 됨이면 옛 기록이다. 아래 명령으로 지우고 다시 껐다 켠다
${RESET_COMMANDS}`,
            ]),
      ].join('\n')
    }
    default:
      throw new Error(USAGE)
  }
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

/** 호스트 응답을 기다리는 5초보다 길고, launcher가 강제로 끝내는 10초보다 짧다. */
const CLOSE_MS = 9000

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
      yes: { type: 'boolean' },
      data: { type: 'boolean' },
    },
  })
  const here = dirname(fileURLToPath(import.meta.url))
  const base = join(
    process.env.LOCALAPPDATA ?? join(homedir(), mac ? 'Library/Application Support' : '.local/share'),
    'krill',
  )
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
      const build = buildOf(readFileSync(fileURLToPath(import.meta.url)))
      let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined
      const stop = () => {
        // launcher가 강제로 끝났으면 대신 끝내 줄 곳이 없다. 닫히지 않으면 스스로 끝난다.
        setTimeout(() => process.exit(1), CLOSE_MS)
        void Promise.resolve(daemon?.close()).then(() => process.exit(0))
      }
      for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, stop)
      if (process.send) {
        // launcher가 띄웠다. launcher가 사라지면 기록을 받을 곳도 없으므로 스스로 닫는다.
        process.on('message', (m) => (m as { type?: unknown } | null)?.type === 'stop' && stop())
        process.once('disconnect', stop)
        for (const s of [process.stdout, process.stderr]) s.on('error', () => undefined)
      }
      daemon = await startDaemon({
        dir,
        // 화면만 맡을 때는 터미널 호스트를 띄우지 않는다.
        ...(values['no-terminals']
          ? {}
          : { binary: values.binary ?? join(here, 'bin', win ? 'orca-terminal-host.exe' : 'orca-terminal-host') }),
        ...(conptyDllPath ? { conptyDllPath } : {}),
        ...(mac && values['no-terminals'] ? { screen: macLauncher(runFile) } : {}),
        port,
        log,
        // launcher는 <설치 폴더>\\app\\<버전>\\daemon.mjs를 띄운다.
        ...(process.send
          ? { install: { root: dirname(dirname(here)), app: basename(here), ...(build ? { build } : {}) } }
          : {}),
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
    case 'screen':
      return console.log(screenCommand(new ScreenSetting(dir), positionals[1]))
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
    const broken = !current && existsSync(join(root, 'current.json'))
    const missing = broken ? '설치 정보가 깨졌다. 설치 명령을 다시 실행한다' : '설치하지 않았다'
    console.log(current ? `버전 ${current.app} (runtime ${current.runtime})` : missing)
    return console.log(`열린 터미널 ${openTerminals(dataDir)}개`)
  }
  if (mac) return await manageMac(command, here, flags)
  if (!win) throw new Error('설치는 Windows와 macOS에서만 된다')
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
처음이면 아래 명령으로 등록 코드를 만들어 Pitter의 설정 > 데몬 · 원격에 붙여 넣는다.
  .\\node.exe daemon.mjs pair`)
}

/** 맥의 데몬은 터미널을 맡지 않고 화면만 맡는다. 켜고 끄기는 Pitter 설정에서 한다. */
export const MAC_INSTALLED = `설치했고 켜져 있다. 로그인할 때마다 저절로 켜진다.
처음이면 아래 명령으로 등록 코드를 만들어 Pitter의 설정 > 데몬 · 원격에 붙여 넣는다.
  ./runtime/node daemon.mjs pair
화면 보기는 꺼져 있다. Pitter의 설정 > 데몬 · 원격에서 켜고, 이 맥에 권한 창이 뜨면 허용한다.`

/** 맥에서는 화면만 맡아 끝낼 터미널이 없다. */
async function manageMac(command: 'install' | 'uninstall', here: string, flags: { data?: boolean }): Promise<void> {
  if (command === 'uninstall') {
    if (flags.data) throw new Error('맥에서는 --data를 쓸 수 없다. 자료 폴더는 늘 남긴다')
    await uninstallMac({ home: homedir(), exec: runFile })
    return console.log('제거했다')
  }
  await installMac({ from: here, home: homedir(), exec: runFile })
  console.log(MAC_INSTALLED)
}
