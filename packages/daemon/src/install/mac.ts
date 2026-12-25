import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readIfExists } from '../session-log.js'
import {
  agentState,
  launchDomain,
  launchTarget,
  macLauncher,
  RESET_COMMANDS,
  resetPermissions,
  SCREEN_LABEL,
  SCREEN_PERMISSION_PLACE,
  type Exec,
} from '../screen-module/launcher-mac.js'
import { readCurrent, rename, writeCurrent } from './current.js'
import {
  INSTALLED,
  installRuntime,
  pruneRuntimes,
  readPack,
  refuseSelf,
  removeRoot,
  sha256,
  stopLauncher,
  stopServing,
  untilReady,
} from './install.js'
import { askLauncher } from './launcher-status.js'
import { escapeXml } from './task-xml.js'
import { installApp, pruneApps } from './update.js'

type Log = (line: string) => void

const DAEMON_LABEL = 'dev.krill.daemon'
const LABELS = [SCREEN_LABEL, DAEMON_LABEL]
const BUNDLE = 'krill Screen.app'
const INFO = 'Contents/Info.plist'
const EXE = 'Contents/MacOS/krill-screen'
const APP = 'daemon.mjs'
/** 화면 앱이 끝난 이유. 커지면 앱이 뜰 때 비운다. */
const SCREEN_LOG = 'screen.log'
const STAGED = 'screen.new'
const RETIRED = 'screen.old'
const REQUIRED = [APP, 'runtime/node', 'runtime/launcher.mjs', `${BUNDLE}/${INFO}`, `${BUNDLE}/${EXE}`]
/** launchd가 끝내라고 한 뒤 강제로 끝낼 때까지 기다리는 시간보다 길게. */
const UNLOAD_MS = 30_000
const LOAD_MS = 10_000
const RETRY_MS = 200

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** `krill` 폴더는 데스크톱 앱과 함께 쓴다. 설치한 파일은 root에, 등록과 설정은 dataDir에만 둔다. */
function places(home: string) {
  const base = join(home, 'Library/Application Support/krill')
  return {
    root: join(base, 'daemon'),
    dataDir: join(base, 'daemon-data'),
    app: join(home, 'Applications', BUNDLE),
    plist: (label: string) => join(home, 'Library/LaunchAgents', `${label}.plist`),
    /** 넣기 전의 새 앱과 치운 앱. 우리 폴더 안이라 쓰다 만 것이 남아도 그냥 지울 수 있다. */
    staged: join(base, 'daemon', STAGED),
    retired: join(base, 'daemon', RETIRED),
  }
}

/** launchd에 올릴 두 plist의 내용. runtime은 설치한 runtime의 id다. */
export function agentPlists(p: { home: string; runtime: string }): { daemon: string; screen: string } {
  const { root, dataDir, app } = places(p.home)
  const at = join(root, 'runtime', p.runtime)
  return {
    // stopped로 끝난 launcher(종료 코드 0)는 다시 켜지 않는다.
    daemon: plist(
      DAEMON_LABEL,
      [join(at, 'node'), join(at, 'launcher.mjs'), root, '--no-terminals'],
      `  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
  <key>Umask</key>
  <integer>${0o77}</integer>`,
    ),
    // 데몬이 부를 때만 뜬다. 권한을 다시 확인하려고 곧바로 다시 띄우므로 기본 10초 간격을 줄인다.
    screen: plist(
      SCREEN_LABEL,
      [join(app, EXE), '--dir', dataDir],
      `  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(join(root, SCREEN_LOG))}</string>
  <key>ThrottleInterval</key>
  <integer>1</integer>`,
    ),
  }
}

const plist = (label: string, args: string[], rest: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${escapeXml(a)}</string>`).join('\n')}
  </array>
${rest}
</dict>
</plist>
`

/**
 * 묶음의 모든 파일을 확인한 다음에만 설치한다. 데몬 파일만 바뀌면 켜진 launcher가 이어받고,
 * 나머지가 바뀌면 데몬을 멈추고 바꾼 뒤 launchd에 다시 올린다.
 */
export async function installMac(o: {
  from: string
  home: string
  exec: Exec
  log?: Log
}): Promise<{ appChanged: boolean }> {
  const { from, home, exec, log = console.log } = o
  const at = places(home)
  const { root, dataDir } = at
  const files = readPack(from, REQUIRED, BUNDLE)
  const foreign = [...LABELS.map(at.plist), at.app].find((path) => existsSync(path) && !isOurs(path))
  if (foreign) throw new Error(`Pitter가 만들지 않은 것이 있어 설치하지 않는다: ${foreign}`)

  for (const dir of [root, dataDir]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
  }
  await clearBundles(at)
  const old = readCurrent(root)
  const runtime = installRuntime(root, join(from, 'runtime'), under(files, 'runtime/'))
  const app = installApp(root, readFileSync(join(from, APP)), files[APP]!)
  const now = { runtime, app, ...(old && old.app !== app ? { previous: old.app } : {}) }

  const installed = readIfExists(join(at.app, EXE))
  // 한 바이트라도 바뀌면 권한이 풀린다. 같으면 손대지 않는다.
  const appChanged = !installed || sha256(installed) !== files[`${BUNDLE}/${EXE}`]
  if (appChanged) stageBundle(join(from, BUNDLE), at.staged, under(files, `${BUNDLE}/`))

  const { daemon, screen } = agentPlists({ home, runtime })
  const plists: Record<string, string> = { [DAEMON_LABEL]: daemon, [SCREEN_LABEL]: screen }
  if (!appChanged && !old?.stopped && (await isLive(root, exec, at.plist, plists))) writeCurrent(root, now)
  else {
    try {
      await stopAgents({ root, exec, log, unloadMs: UNLOAD_MS }, LABELS)
      if (appChanged) {
        const reset = async () => {
          if (!(await resetPermissions(exec, log)))
            log(`krill Screen을 허용해도 화면이 나오지 않으면 아래 명령으로 직접 지운다
${RESET_COMMANDS}`)
        }
        // 바꾸기 전에 지운다. 그 사이에 끊겨도 다음 설치가 앱이 다른 것을 보고 다시 지운다.
        if (installed) await reset()
        swapBundle(at)
        // 제거한 앱이 남긴 기록이 있을 수 있다. macOS가 번들 ID로 앱을 찾으므로 처음이면 앱을 넣은 뒤에 한다.
        if (!installed) await reset()
        if (installed)
          log(`화면 앱이 바뀌어 권한을 다시 허용해야 한다. 화면을 켜 두었으면 screen off를 하고 몇 초 뒤 screen on을 해서 권한 창을 띄운다
허용하는 곳: 시스템 설정 > 개인정보 보호 및 보안 > ${SCREEN_PERMISSION_PLACE}, 손쉬운 사용`)
      }
      for (const label of LABELS) writePlist(at.plist(label), plists[label]!)
      writeCurrent(root, now)
      for (const label of LABELS) await load(exec, label, at.plist(label))
    } catch (e) {
      throw new Error(`설치를 끝내지 못했고 데몬이 꺼져 있을 수 있다. 고친 뒤 다시 설치한다: ${(e as Error).message}`, {
        cause: e,
      })
    }
  }
  await untilReady(root, { runtime, app })
  await clearBundles(at)
  pruneApps(root, [app, ...(old ? [old.app] : [])])
  await pruneRuntimes(root, [runtime, ...(old ? [old.runtime] : [])])
  return { appChanged }
}

/** 데몬을 끝내고 설치한 파일만 지운다. 무엇을 내리고 지울지 먼저 알린다. 등록 정보와 켜짐 상태는 남긴다. */
export async function uninstallMac(o: { home: string; exec: Exec; log?: Log; unloadMs?: number }): Promise<void> {
  const { home, exec, log = console.log, unloadMs = UNLOAD_MS } = o
  const at = places(home)
  const { root, dataDir } = at
  refuseSelf(root)
  const ours = (path: string) => {
    if (!existsSync(path) || isOurs(path)) return true
    log(`Pitter가 만든 것이 아니라서 그대로 둔다: ${path}`)
    return false
  }
  const labels = LABELS.filter((label) => ours(at.plist(label)))
  // 강제로 끝난 launcher는 소켓 파일을 남긴다.
  const inRoot = [...INSTALLED, 'l.sock', SCREEN_LOG, STAGED, RETIRED].map((name) => join(root, name))
  const removeApp = ours(at.app)
  const targets = [...labels.map(at.plist), ...(removeApp ? [at.app] : []), ...inRoot]
  for (const label of labels) if (await isLoaded(exec, label)) log(`내린다: ${label}`)
  for (const path of targets) if (existsSync(path)) log(`지운다: ${path}`)
  if (removeApp) log('지운다: krill Screen의 권한 기록')

  await stopAgents({ root, exec, log, unloadMs }, labels)
  // macOS가 번들 ID로 앱을 찾으므로 앱을 지우기 전에 한다.
  if (removeApp && !(await resetPermissions(exec, log)))
    log(`krill Screen의 권한 기록이 남았을 수 있다. 시스템 설정에서 지우거나 아래 명령을 실행한다
${RESET_COMMANDS}`)
  await stopServing((args) => {
    if (args.at(-1) === 'off') log(`지운다: tailscale ${args.join(' ')}`)
    return exec('tailscale', args)
  }).catch((e: Error) => log(`tailscale serve를 확인하지 못했다: ${e.message}`))

  if (removeApp && existsSync(at.app)) {
    // 지우다 멈춰도 반만 남은 앱이 제자리에 있지 않게 먼저 치운다.
    await clearBundles(at)
    mkdirSync(root, { recursive: true, mode: 0o700 })
    rename(at.app, at.retired)
  }
  for (const path of [...labels.map(at.plist), ...inRoot]) await rm(path, { recursive: true, force: true })
  removeRoot(root, log)
  log(`등록 정보와 화면 설정은 ${dataDir}에 남겼다`)
}

/** 앞부분이 prefix인 파일만 골라 앞부분을 뗀다. */
const under = (files: Record<string, string>, prefix: string) =>
  Object.fromEntries(
    Object.entries(files)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, hash]) => [name.slice(prefix.length), hash]),
  )

/** 우리가 만든 plist나 앱인지 안에 적힌 이름으로 본다. */
function isOurs(path: string): boolean {
  const agent = LABELS.find((label) => path.endsWith(`/${label}.plist`))
  const text = readIfExists(agent ? path : join(path, INFO))?.toString('utf8') ?? ''
  const name = new RegExp(`<key>${agent ? 'Label' : 'CFBundleIdentifier'}</key>\\s*<string>([^<]*)</string>`).exec(text)
  return name?.[1] === (agent ?? SCREEN_LABEL)
}

// ── launchd ──

/** 지금 켜진 launcher가 그대로 이어받을 수 있는지 본다. */
async function isLive(
  root: string,
  exec: Exec,
  at: (label: string) => string,
  plists: Record<string, string>,
): Promise<boolean> {
  for (const label of LABELS) {
    if (readIfExists(at(label))?.toString('utf8') !== plists[label]) return false
    if ((await agentState(exec, label)) === 'none') return false
  }
  // 답하지 않는 launcher는 이어받지 못한다.
  return (await askLauncher(root).catch(() => undefined)) !== undefined
}

type Stopping = { root: string; exec: Exec; log: Log; unloadMs: number }

/** 데몬과 화면 앱이 스스로 끝나게 한 뒤 launchd에서 내린다. 스스로 끝나지 않으면 launchd가 끝낸다. */
async function stopAgents(o: Stopping, labels: string[]): Promise<void> {
  const { root, exec, log } = o
  const gently = (stopping: Promise<void>) =>
    stopping.catch((e: Error) => log(`스스로 끝나지 않아 launchd로 끝낸다: ${e.message}`))
  const ownDaemon = labels.includes(DAEMON_LABEL)
  // current.json이 없거나 깨졌으면 알릴 길이 없어 launchd가 끝낸다.
  if (readCurrent(root)) await (ownDaemon ? gently(stopLauncher(root)) : stopLauncher(root))
  if (ownDaemon) await unload(o, DAEMON_LABEL)
  if (!labels.includes(SCREEN_LABEL)) return
  await gently(macLauncher(exec).stop())
  await unload(o, SCREEN_LABEL)
}

/** 확인하지 못하면 남아 있는 것으로 본다. */
const isLoaded = async (exec: Exec, label: string) => (await agentState(exec, label).catch(() => 'running')) !== 'none'

/** 내린 것이 목록에서 사라질 때까지 기다린다. 올린 적이 없으면 할 일이 없다. */
async function unload({ exec, unloadMs }: Stopping, label: string): Promise<void> {
  if (!(await isLoaded(exec, label))) return
  // 아직 내리는 중이어도 실패로 나온다. 결과는 상태로 본다.
  const failed = await exec('launchctl', ['bootout', launchTarget(label)]).then(
    () => undefined,
    (e: Error) => e,
  )
  for (const until = Date.now() + unloadMs; await isLoaded(exec, label); await sleep(RETRY_MS))
    if (Date.now() > until) throw failed ?? new Error(`${label}을 launchd에서 내리지 못했다`)
}

/** 방금 내렸으면 잠깐 올리지 못할 때가 있어 다시 해 본다. */
async function load(exec: Exec, label: string, path: string): Promise<void> {
  for (const until = Date.now() + LOAD_MS; ; await sleep(RETRY_MS)) {
    try {
      await exec('launchctl', ['bootstrap', launchDomain(), path])
      return
    } catch (e) {
      if ((await agentState(exec, label)) !== 'none') return
      if (Date.now() > until) throw e
    }
  }
}

/** 쓰다 만 파일을 남기지 않는다. launchd는 남이 고칠 수 있는 plist를 받지 않는다. */
function writePlist(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.tmp`, text)
  chmodSync(`${path}.tmp`, 0o644)
  rename(`${path}.tmp`, path)
}

// ── 앱 묶음 ──

type Places = ReturnType<typeof places>

/** 데몬을 멈추기 전에 새 앱을 우리 폴더에 복사해 확인한다. */
function stageBundle(from: string, to: string, files: Record<string, string>): void {
  for (const [name, expected] of Object.entries(files)) {
    const path = join(to, name)
    mkdirSync(dirname(path), { recursive: true })
    copyFileSync(join(from, name), path)
    if (sha256(readFileSync(path)) !== expected) throw new Error(`화면 앱의 ${name}을 제대로 쓰지 못했다`)
  }
}

/** 이름만 바꿔 넣는다. 새 앱을 넣지 못하면 앞의 앱을 되돌린다. */
function swapBundle({ app, staged, retired }: Places): void {
  mkdirSync(dirname(app), { recursive: true })
  const replacing = existsSync(app)
  if (replacing) rename(app, retired)
  try {
    rename(staged, app)
  } catch (e) {
    if (replacing) rename(retired, app)
    throw e
  }
}

async function clearBundles({ staged, retired }: Places): Promise<void> {
  for (const path of [staged, retired]) await rm(path, { recursive: true, force: true })
}
