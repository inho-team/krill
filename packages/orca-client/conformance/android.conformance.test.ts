import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { AdbClient, openTunnel, startScrcpy, type OrcaConnection, type OrcaTunnel } from '../src/index.js'
import type { ScrcpyPacket } from '../src/scrcpy.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'

// 이 프로세스가 에뮬레이터를 직접 띄울 수 있는 기기(macbook)에서만 시험한다. 터널은 그 기기의 adb(5037)로 낸다.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('PITTER_CONFORMANCE_HOST로 기기 이름을 정한다(예: macbook).')
const local = hostName === 'macbook'
const PREFIX = 'krill-conf-avd-'

type Sdk = { root: string; adb: string; emulator: string; avdmanager: string; image: string }

/** ANDROID_HOME, /opt/homebrew/share/android-commandlinetools, ~/Library/Android/sdk 순서로 쓸 수 있는 SDK를 찾는다. */
function findSdk(): Sdk | string {
  const roots = [
    process.env.ANDROID_HOME,
    '/opt/homebrew/share/android-commandlinetools',
    join(homedir(), 'Library/Android/sdk'),
  ].filter((r): r is string => !!r)
  const missing: string[] = []
  for (const root of roots) {
    const adb = join(root, 'platform-tools/adb')
    const emulator = join(root, 'emulator/emulator')
    const avdmanager = [
      join(root, 'cmdline-tools/latest/bin/avdmanager'),
      join(root, 'cmdline-tools/bin/avdmanager'),
    ].find(existsSync)
    const image = findImage(root)
    if (existsSync(adb) && existsSync(emulator) && avdmanager && image)
      return { root, adb, emulator, avdmanager, image }
    missing.push(root)
  }
  return `쓸 수 있는 Android SDK(adb·emulator·avdmanager·arm64 시스템 이미지)가 없다: ${missing.join(', ')}`
}

function findImage(root: string): string | undefined {
  const base = join(root, 'system-images')
  if (!existsSync(base)) return undefined
  for (const api of readdirSync(base).sort().reverse())
    for (const tag of readdirSync(join(base, api)))
      if (existsSync(join(base, api, tag, 'arm64-v8a'))) return `system-images;${api};${tag};arm64-v8a`
  return undefined
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect(port, '127.0.0.1')
    s.once('connect', () => (s.destroy(), resolve(true)))
    s.once('error', () => resolve(false))
  })
}

let conn: OrcaConnection
let tunnel: OrcaTunnel | undefined
let sdk: Sdk | undefined
let skipReason: string | undefined
let avdName: string | undefined
let avdCreated = false
let emu: ChildProcess | undefined
let serial: string | undefined
let startedAdbServer = false
let adbEnv: NodeJS.ProcessEnv = process.env

const run = (bin: string, args: string[], input?: string) =>
  execFileSync(bin, args, { encoding: 'utf8', env: adbEnv, input, stdio: ['pipe', 'pipe', 'pipe'] })

beforeAll(async () => {
  if (!local) {
    skipReason = `${hostName}: 이 기기가 아니라 에뮬레이터를 만들 수 없다(macbook에서만 실행)`
    return
  }
  const found = findSdk()
  if (typeof found === 'string') {
    skipReason = found
    return
  }
  sdk = found
  adbEnv = { ...process.env, ANDROID_HOME: sdk.root, ANDROID_SDK_ROOT: sdk.root }
  prepareDevHome()
  conn = loadDevHost(hostName)
  // 이미 떠 있는 adb 서버는 그대로 둔다. 없을 때만 우리가 띄우고, 끝에 그때만 끈다.
  if (!(await portOpen(5037))) {
    run(sdk.adb, ['start-server'])
    startedAdbServer = true
  }
  tunnel = await openTunnel(conn)
}, 120_000)

afterAll(async () => {
  // 1) 에뮬레이터: emu kill 우선, 남았으면 기록한 PID에만 SIGTERM.
  if (serial && sdk) {
    try {
      run(sdk.adb, ['-s', serial, 'emu', 'kill'])
    } catch {
      // 이미 꺼졌다.
    }
  }
  if (emu && emu.exitCode === null && emu.signalCode === null) {
    const exited = new Promise<void>((r) => emu!.once('exit', () => r()))
    await Promise.race([exited, sleep(30_000)])
    if (emu.exitCode === null && emu.signalCode === null) {
      console.log(`에뮬레이터 PID ${emu.pid}에 SIGTERM`)
      emu.kill('SIGTERM')
      await Promise.race([exited, sleep(15_000)])
    }
  }
  // 2) AVD 삭제: 대상을 먼저 출력하고 접두어가 맞을 때만.
  if (avdCreated && avdName && sdk) {
    console.log(`정리 대상: ${PREFIX}* 시험 AVD`)
    if (avdName.startsWith(PREFIX)) {
      try {
        run(sdk.avdmanager, ['delete', 'avd', '-n', avdName])
      } catch (e) {
        // 명령 원문에는 SDK 경로(사용자 폴더)가 섞일 수 있어 종료 코드만 남긴다.
        console.log(`AVD 삭제 실패: exit ${(e as { status?: unknown }).status ?? '?'}`)
      }
    }
  }
  tunnel?.close()
  if (startedAdbServer && sdk) run(sdk.adb, ['kill-server'])
}, 120_000)

/** 새로 나타난 serial 중 AVD 이름이 우리 것인 기기를 찾아 부팅을 기다린다(다른 기기는 읽기만). */
async function booted(adb: AdbClient, before: Set<string>, name: string, child: ChildProcess): Promise<string> {
  const checked = new Set<string>()
  const deadline = Date.now() + 8 * 60_000
  while (!serial) {
    if (Date.now() > deadline) throw new Error('에뮬레이터가 adb에 나타나지 않았다')
    if (child.exitCode !== null) throw new Error(`에뮬레이터가 먼저 끝났다(코드 ${child.exitCode})`)
    for (const d of await adb.devices()) {
      if (before.has(d.serial) || d.state !== 'device' || checked.has(d.serial)) continue
      if ((await adb.avdName(d.serial)) === name) serial = d.serial
      else checked.add(d.serial)
    }
    if (!serial) await sleep(3000)
  }
  while ((await adb.shell(serial, 'getprop sys.boot_completed')).trim() !== '1') {
    if (Date.now() > deadline) throw new Error('에뮬레이터 부팅이 끝나지 않았다')
    await sleep(3000)
  }
  return serial
}

/** 설정 앱의 검색 칸에 한글을 적고, 화면에 적힌 글을 읽는다. */
async function checkTyping(adb: AdbClient, serial: string, session: Awaited<ReturnType<typeof startScrcpy>>) {
  let screen = ''
  const field = async () => {
    screen = await adb
      .shell(serial, 'uiautomator dump /sdcard/pitter.xml >/dev/null 2>&1 && cat /sdcard/pitter.xml')
      .catch(() => '')
    return /<node[^>]*class="android.widget.(?:EditText|AutoCompleteTextView)"[^>]*>/.exec(screen)?.[0] ?? ''
  }
  const opened = Date.now() + 120_000
  while (!(await field()).includes('focused="true"')) {
    if (Date.now() > opened) throw new Error(`검색 칸이 없다: ${screen.match(/text="[^"]+"/g)?.join(' ')}`)
    await adb.shell(serial, 'am start -a android.settings.APP_SEARCH_SETTINGS')
    await sleep(5000)
  }
  const copied: string[] = []
  session.onCopied((t) => copied.push(t))
  await session.text('안녕')
  await session.text('하세요 ok')
  session.key(67)
  const typed = Date.now() + 20_000
  while (!(await field()).includes('text="안녕하세요 o"') && Date.now() < typed) await sleep(500)
  expect(await field()).toContain('text="안녕하세요 o"')
  // 처음부터 고르고 잘라 낸다. 기기에서 복사한 글만 알려 온다.
  session.key(122, true)
  await sleep(500)
  await adb.shell(serial, 'input keyevent 277')
  const cut = Date.now() + 10_000
  while (copied.length === 0 && Date.now() < cut) await sleep(200)
  expect(copied).toEqual(['안녕하세요 o'])
}

test(
  '에뮬레이터를 띄워 scrcpy 영상 key 패킷을 받고 터치를 보낸다',
  async (ctx) => {
    if (skipReason || !sdk) {
      console.log(`건너뜀: ${skipReason}`)
      return ctx.skip()
    }
    const adb = new AdbClient(() => tunnel!.open(5037))
    const before = new Set((await adb.devices()).map((d) => d.serial))

    avdName = `${PREFIX}${randomBytes(4).toString('hex')}`
    run(sdk.avdmanager, ['create', 'avd', '-n', avdName, '-k', sdk.image], 'no\n')
    avdCreated = true
    emu = spawn(sdk.emulator, ['-avd', avdName, '-no-window', '-no-audio', '-no-snapshot'], {
      stdio: 'ignore',
      env: adbEnv,
    })
    console.log(`에뮬레이터 시작(${PREFIX}*), PID ${emu.pid}`)

    serial = await booted(adb, before, avdName, emu)
    console.log('부팅 완료')

    const session = await startScrcpy(adb, serial, { maxSize: 1024, bitRate: 4_000_000 })
    const packets: (ScrcpyPacket & { at: number })[] = []
    const t0 = Date.now()
    session.onPacket((p) => packets.push({ ...p, at: Date.now() - t0 }))
    let ended = false
    session.onEnd(() => (ended = true))
    try {
      expect(session.width).toBeGreaterThan(0)
      expect(session.height).toBeGreaterThan(0)
      const keyDeadline = Date.now() + 15_000
      while (!packets.some((p) => p.kind === 'key') && Date.now() < keyDeadline) await sleep(200)
      expect(packets.some((p) => p.kind === 'config')).toBe(true)
      expect(packets.some((p) => p.kind === 'key')).toBe(true)

      session.touch('down', 0.5, 0.5)
      session.touch('up', 0.5, 0.5)
      session.key(3)
      // 키프레임 간격 관찰(2초 설정이 먹었는지): 7초 더 받아 key 패킷 시각을 출력한다.
      await sleep(7000)
      const keys = packets.filter((p) => p.kind === 'key').map((p) => p.at)
      console.log(`영상 ${session.width}x${session.height}, 패킷 ${packets.length}개, key 시각(ms): ${keys.join(', ')}`)
      expect(ended).toBe(false)

      await checkTyping(adb, serial, session)
    } finally {
      session.close()
    }
  },
  12 * 60_000,
)
