import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import * as z from 'zod'
import { HostClient, HostRefused } from '../host/client.js'
import { hostAddress } from '../host/process.js'
import { DAEMON_PORT } from '../protocol.js'
import { readIfExists } from '../session-log.js'
import { changeCurrent, readCurrent, rename, type Current } from './current.js'
import { askLauncher, LAUNCHER_ID, type LauncherStatus } from './launcher-status.js'
import { TASK_NAME, taskMark, taskXml } from './task-xml.js'
import { installApp, pruneApps } from './update.js'

export type Exec = (args: string[]) => Promise<string>
type Common = { root: string; dataDir: string; schtasks: Exec; log(line: string): void }

const HOST = 'bin/orca-terminal-host.exe'
const APP = 'daemon.mjs'
const REQUIRED = ['node.exe', 'launcher.mjs', APP, HOST, 'bin/conpty/conpty.dll', 'bin/conpty/OpenConsole.exe']
/** launcher가 새 데몬을 기다리는 30초에, 앞 데몬을 닫고 되돌리는 시간을 더한다. */
const READY_MS = 60_000
const STOP_MS = 30_000
/** 예약 작업을 켜 달라고 되풀이하는 시간과 간격 */
const RUN_MS = 30_000
const RUN_AGAIN_MS = 2000
const HOST_STOP_MS = 10_000
/** launcher를 바꾸는 동안 받아도 끝내지 않는 신호. Ctrl+C와 창 닫기도 여기에 든다. */
const STAY = ['SIGINT', 'SIGTERM', 'SIGHUP', ...(process.platform === 'win32' ? (['SIGBREAK'] as const) : [])] as const
/** 설치 폴더에 우리가 만드는 것. 지울 때 이것만 지운다. */
export const INSTALLED = ['app', 'runtime', 'current.json', 'current.lock', LAUNCHER_ID, 'daemon.log', 'daemon.log.1']

const Manifest = z.object({ sha256: z.record(z.string(), z.string()) })
export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** 지금 설치된 버전. current.json이 깨졌으면 켜진 launcher가 알려 준 것을 쓴다. */
function known(root: string, on: LauncherStatus | true | undefined): Current | undefined {
  const saved = readCurrent(root)
  if (saved) {
    const { stopped: _stopped, replacing: _replacing, ...current } = saved
    return current
  }
  return on && on !== true && on.runtime && on.app ? { runtime: on.runtime, app: on.app } : undefined
}

/**
 * 작업을 켜고 launcher가 답할 때까지 기다린다.
 * 방금 끝난 launcher의 작업이 아직 끝나는 중이면 IgnoreNew가 요청을 버리므로 되풀이한다.
 */
async function run(root: string, schtasks: Exec): Promise<void> {
  for (const until = Date.now() + RUN_MS; ;) {
    const failed = await schtasks(['/Run', '/TN', TASK_NAME]).then(
      () => undefined,
      (e: Error) => e,
    )
    for (const again = Date.now() + RUN_AGAIN_MS; Date.now() < again; await sleep(100))
      if (await askLauncher(root).catch(() => true)) return
    if (Date.now() > until) throw failed ?? new Error('예약 작업이 launcher를 켜지 않는다')
  }
}

/** 바꾸다 실패했다. 새 launcher를 끝내고 앞 launcher를 다시 켠다. 다음 로그인 때도 앞 버전이 켜진다. */
async function goBack(
  root: string,
  old: Current,
  opts: { hadId: boolean; schtasks: Exec; register(): Promise<void> },
): Promise<void> {
  const off = await stopLauncher(root, undefined, { replacing: Date.now() }).then(
    () => true,
    () => false,
  )
  // launcher.id를 모르는 launcher로 돌아간다. 남겨 두면 다른 이름으로 물어 꺼진 것으로 본다.
  if (off && !opts.hadId) await rm(join(root, LAUNCHER_ID), { force: true })
  changeCurrent(root, () => old)
  await opts.register()
  await run(root, opts.schtasks)
}

/** 묶음의 모든 파일을 확인한 다음에만 설치한다. 켜져 있으면 터미널을 둔 채 새 버전으로 바꾼다. */
export async function install(
  opts: Common & { pack: string; hostSha256: string; userId: string; conhost: string },
): Promise<void> {
  const { root, pack, schtasks, log } = opts
  const files = readPack(pack)
  if (files[HOST] !== opts.hostSha256) throw new Error('확인한 터미널 호스트가 아니라서 설치하지 않는다')
  const task = await findTask(root, schtasks)
  if (task === 'other') throw new Error(`이름이 ${TASK_NAME}인 다른 예약 작업이 있어 설치하지 않는다`)

  // 답하지 않는 것도 켜져 있는 것이다. 꺼져 있으면 undefined다.
  const on = await askLauncher(root).catch(() => true as const)
  const old = known(root, on)
  const runtime = installRuntime(root, pack, files)
  const app = installApp(root, readFileSync(join(pack, APP)), files[APP]!)
  const changed = old && (old.app !== app || old.runtime !== runtime)
  const next = { runtime, app, ...(changed ? { previous: old.app, previousRuntime: old.runtime } : {}) }

  let ours = task === 'ours'
  const register = async (id: string) => {
    const at = join(root, 'runtime', id)
    const path = join(root, 'task.xml')
    const xml = taskXml({ ...opts, node: join(at, 'node.exe'), launcher: join(at, 'launcher.mjs') })
    writeFileSync(path, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]))
    try {
      // 확인한 뒤에 다른 작업이 생겼으면 덮어쓰지 않고 실패하게, 우리 것일 때만 /F를 쓴다.
      await schtasks(['/Create', '/TN', TASK_NAME, '/XML', path, ...(ours ? ['/F'] : [])])
      ours = true
    } finally {
      unlinkSync(path)
    }
  }
  if (on && old && old.runtime !== runtime) {
    log('켜져 있는 데몬을 launcher까지 새 버전으로 바꾼다. 열린 터미널은 계속 돈다')
    const hadId = existsSync(join(root, LAUNCHER_ID))
    // 도중에 끝나면 데몬이 꺼진 채 남는다. 길어야 몇 분이라 끝까지 한다.
    const stay = () => log('바꾸는 중이라 지금은 멈추지 않는다. 끝나면 알린다')
    for (const signal of STAY) process.on(signal, stay)
    try {
      // 강제로 끝나도 새 launcher가 다시 켤 수 있게, 앞 launcher가 끝나기를 기다리기 전에 작업부터 바꾼다.
      await markStopped(root, { replacing: Date.now() })
      await register(runtime)
      await stopLauncher(root, undefined, { replacing: Date.now() })
      changeCurrent(root, () => next)
      await run(root, schtasks)
      await untilReady(root, next)
    } catch (e) {
      await goBack(root, old, { hadId, schtasks, register: () => register(old.runtime) }).catch((x: Error) =>
        log(`앞 버전을 다시 켜지 못했다. 설치 명령을 다시 실행한다: ${x.message}`),
      )
      throw e
    } finally {
      for (const signal of STAY) process.off(signal, stay)
    }
  } else if (on) {
    log('켜져 있는 데몬을 새 버전으로 바꾼다. 열린 터미널은 계속 돈다')
    changeCurrent(root, () => next)
    await untilReady(root, next)
    await register(runtime)
  } else {
    changeCurrent(root, () => next)
    await register(runtime)
    await run(root, schtasks)
    await untilReady(root, next)
  }
  // 켜진 뒤 곧 죽으면 launcher가 앞 버전으로 되돌린다.
  pruneApps(root, [app, ...(old ? [old.app] : [])])
  await pruneRuntimes(root, [runtime, ...(old ? [old.runtime] : [])])
}

/** 묶음의 파일과 해시. 이름에 공백이 든 폴더는 spaced로 알려 준 것 하나만 받는다. */
export function readPack(pack: string, required = REQUIRED, spaced?: string): Record<string, string> {
  const raw = readIfExists(join(pack, 'manifest.json'))
  if (!raw) throw new Error('설치 묶음이 아니다. 압축을 푼 폴더의 daemon.mjs로 실행한다')
  const { sha256: files } = Manifest.parse(JSON.parse(raw.toString('utf8')))
  for (const name of required) if (!files[name]) throw new Error(`설치 묶음에 ${name}이 없다`)
  for (const [name, expected] of Object.entries(files)) {
    const plain = spaced && name.startsWith(`${spaced}/`) ? name.slice(spaced.length + 1) : name
    if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(plain)) throw new Error(`설치 묶음의 파일 이름이 이상하다: ${name}`)
    const data = readIfExists(join(pack, name))
    if (!data || sha256(data) !== expected) throw new Error(`설치 묶음의 ${name}이 빠졌거나 깨졌다. 다시 내려받는다`)
  }
  return files
}

/** daemon.mjs를 뺀 나머지를 runtime\<id>에 둔다. id는 내용으로 정해져 실행 중인 파일을 덮어쓰지 않는다. */
export function installRuntime(root: string, pack: string, files: Record<string, string>): string {
  const names = Object.keys(files)
    .filter((n) => n !== APP)
    .sort()
  const id = sha256(names.map((n) => `${files[n]} ${n}\n`).join('')).slice(0, 12)
  const dir = join(root, 'runtime', id)
  const check = (at: string) => {
    for (const n of names) {
      const data = readIfExists(join(at, n))
      if (!data || sha256(data) !== files[n]) throw new Error(`설치한 ${n}이 깨졌다: ${at} 폴더를 지우고 다시 설치한다`)
    }
  }
  if (!existsSync(dir)) {
    const temp = `${dir}.tmp`
    for (const n of names) {
      mkdirSync(dirname(join(temp, n)), { recursive: true })
      copyFileSync(join(pack, n), join(temp, n))
    }
    check(temp)
    rename(temp, dir)
  } else check(dir)
  return id
}

export async function untilReady(root: string, want: { runtime: string; app: string }): Promise<void> {
  const until = Date.now() + READY_MS
  while (Date.now() < until) {
    const now = readCurrent(root)
    if (now && (now.app !== want.app || now.runtime !== want.runtime))
      throw new Error(`새 버전이 켜지지 않아 앞 버전으로 돌아갔다. ${join(root, 'daemon.log')}를 확인한다`)
    // 새 데몬을 띄우는 동안 launcher가 잠깐 답하지 못할 수 있다. READY_MS까지 다시 묻는다.
    const status = await askLauncher(root).catch(() => undefined)
    if (status?.ready && status.app === want.app && status.runtime === want.runtime) return
    await sleep(200)
  }
  throw new Error(`데몬이 켜지지 않았다. ${join(root, 'daemon.log')}를 확인한다`)
}

export async function pruneRuntimes(root: string, keep: string[]): Promise<void> {
  for (const name of readdirSync(join(root, 'runtime'))) {
    if (keep.includes(name)) continue
    const dir = join(root, 'runtime', name)
    const trash = name.endsWith('.old') ? dir : `${dir}.old`
    try {
      // 안의 파일을 쓰고 있으면 이름을 바꿀 수 없다. 반만 지워지지 않게 먼저 바꿔 본다.
      if (trash !== dir) rename(dir, trash)
      await rm(trash, { recursive: true, force: true })
    } catch {
      // 켜져 있는 launcher나 호스트가 쓰고 있다. 다음 설치 때 지운다.
    }
  }
}

/** 이름으로 찾지 못한 것만으로는 없다고 보지 않는다. 있는데 조회만 실패했으면 남의 작업이나 켜진 데몬을 건드린다. */
async function findTask(root: string, schtasks: Exec): Promise<'none' | 'ours' | 'other'> {
  const xml = await schtasks(['/Query', '/TN', TASK_NAME, '/XML']).catch(() => undefined)
  if (xml !== undefined)
    return xml.replaceAll('\0', '').includes(`<Source>${taskMark(root)}</Source>`) ? 'ours' : 'other'
  // 다른 작업의 이름이 들어 있으므로 목록은 기록하지 않는다.
  const all = await schtasks(['/Query', '/FO', 'CSV', '/NH']).catch(() => undefined)
  const mine = `"\\${TASK_NAME}"`
  if (all === undefined || all.split(/\r?\n/).some((line) => line.split(',')[0]!.toLowerCase() === mine))
    throw new Error('예약 작업을 확인하지 못해 아무것도 바꾸지 않았다. 잠시 뒤 다시 실행한다')
  return 'none'
}

/** 지금 호스트가 쥐고 있는 터미널 수. 호스트가 이미 끝났으면 셸도 끝난 것이다. */
export function openTerminals(dataDir: string): number {
  const dir = join(dataDir, 'sessions')
  if (!existsSync(dir)) return 0
  return readdirSync(dir).filter((id) => {
    try {
      const saved = JSON.parse(readFileSync(join(dir, id, 'session.json'), 'utf8')) as {
        alive?: boolean
        hostPid: number
      }
      return saved.alive && isRunning(saved.hostPid)
    } catch {
      return false
    }
  }).length
}

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** 작업, 데몬, 호스트를 끝내고 설치한 파일을 지운다. 등록 정보와 터미널 기록은 data일 때만 지운다. */
export async function uninstall(opts: Common & { tailscale: Exec; data?: boolean; yes?: boolean }): Promise<void> {
  const { root, dataDir, schtasks, tailscale, log } = opts
  refuseSelf(root)
  const open = openTerminals(dataDir)
  if (open && !opts.yes) throw new Error(`열린 터미널 ${open}개가 끝난다. 그래도 제거하려면 --yes를 붙인다`)

  // 1분마다 다시 켜므로 작업부터 지운다.
  const task = await findTask(root, schtasks)
  if (task === 'ours') await schtasks(['/Delete', '/TN', TASK_NAME, '/F'])
  if (task === 'other') log(`이름이 ${TASK_NAME}인 다른 예약 작업은 그대로 둔다`)
  // 대신 끝내 줄 launchd가 없으므로, 답하지 않는 것도 아직 켜져 있는 것으로 보고 기다린다.
  await stopLauncher(root, () => askLauncher(root).catch(() => true))
  await stopHost(dataDir)
  await stopServing(tailscale).catch((e: Error) => log(`tailscale serve를 확인하지 못했다: ${e.message}`))

  const gone = { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }
  for (const name of INSTALLED) await rm(join(root, name), gone)
  removeRoot(root, log)
  if (opts.data) await rm(dataDir, gone)
  else log(`등록 정보와 터미널 기록은 ${dataDir}에 남겼다`)
}

/** 실행 중인 node가 든 폴더는 지우지 않는다. */
export function refuseSelf(root: string, execPath = process.execPath): void {
  if (
    resolve(execPath)
      .toLowerCase()
      .startsWith(`${resolve(root)}${sep}`.toLowerCase())
  )
    throw new Error(
      `설치된 파일로는 자신을 지울 수 없다. 압축을 푼 설치 묶음의 ${process.platform === 'win32' ? 'node.exe' : 'runtime/node'}로 실행한다`,
    )
}

async function markStopped(root: string, extra: Partial<Current> = {}): Promise<boolean> {
  const current = known(root, await askLauncher(root).catch(() => undefined))
  if (!current) return false
  changeCurrent(root, (now) => ({ ...(now ?? current), stopped: true, replacing: undefined, ...extra }))
  return true
}

/** launcher에 멈추라고 알리고 데몬까지 닫힐 때까지 기다린다. 이미 꺼져 있으면 바로 끝난다. */
export async function stopLauncher(
  root: string,
  isOn: () => Promise<unknown> = () => askLauncher(root),
  extra: Partial<Current> = {},
): Promise<void> {
  let marked = await markStopped(root, extra)
  for (const until = Date.now() + STOP_MS; await isOn(); await sleep(200)) {
    if (Date.now() > until) throw new Error('데몬이 끝나지 않아 파일을 지우지 않았다. 잠시 뒤 다시 실행한다')
    // current.json이 깨졌고 첫 조회가 실패했으면 launcher가 응답할 때 다시 복구한다.
    if (!marked) marked = await markStopped(root, extra)
  }
}

/** 비운 설치 폴더를 지운다. */
export function removeRoot(root: string, log: (line: string) => void): void {
  try {
    rmdirSync(root)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') log(`다른 파일이 있어 ${root} 폴더는 남긴다`)
  }
}

/** 데몬이 닫힌 뒤에도 남은 호스트를 끝낸다. 셸도 함께 끝난다. */
async function stopHost(dataDir: string): Promise<void> {
  const { endpoint, tokenPath } = hostAddress(dataDir)
  const until = Date.now() + HOST_STOP_MS
  for (;;) {
    try {
      const host = await HostClient.connect({ endpoint, tokenPath, startBuffered: false, timeoutMs: 0 })
      const { pid } = host.hello
      await host.call({ op: 'shutdown' }).catch(() => undefined)
      host.destroy()
      while (isRunning(pid)) {
        if (Date.now() > until) throw new Error('터미널 호스트가 끝나지 않아 파일을 지우지 않았다')
        await sleep(100)
      }
      return
    } catch (e) {
      if (['ENOENT', 'ECONNREFUSED'].includes((e as NodeJS.ErrnoException).code ?? '')) return
      // 방금 닫힌 데몬의 연결을 아직 쥐고 있으면 잠깐 거절한다.
      if (!(e instanceof HostRefused) || Date.now() > until) throw e
      await sleep(100)
    }
  }
}

export async function stopServing(tailscale: Exec): Promise<void> {
  const status = JSON.parse((await tailscale(['serve', 'status', '--json'])) || '{}') as {
    TCP?: Record<string, { TCPForward?: string }>
  }
  if (status.TCP?.[DAEMON_PORT]?.TCPForward === `127.0.0.1:${DAEMON_PORT}`)
    await tailscale(['serve', `--tcp=${DAEMON_PORT}`, 'off'])
}
