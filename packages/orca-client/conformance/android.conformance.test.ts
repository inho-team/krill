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

// Tested only on the device where this process can start an emulator itself (macbook). The tunnel goes to that device's adb (5037).
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const local = hostName === 'macbook'
const PREFIX = 'krill-conf-avd-'

type Sdk = { root: string; adb: string; emulator: string; avdmanager: string; image: string }

/** Looks for a usable SDK in ANDROID_HOME, /opt/homebrew/share/android-commandlinetools and ~/Library/Android/sdk, in that order. */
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
  return `No usable Android SDK (adb, emulator, avdmanager, arm64 system image): ${missing.join(', ')}`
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
    skipReason = `${hostName}: not this device, so an emulator cannot be created (runs only on macbook)`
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
  // An adb server that is already running is left alone. Only if there is none do we start one, and only then stop it at the end.
  if (!(await portOpen(5037))) {
    run(sdk.adb, ['start-server'])
    startedAdbServer = true
  }
  tunnel = await openTunnel(conn)
}, 120_000)

afterAll(async () => {
  // 1) Emulator: emu kill first; if it is still there, SIGTERM only to the recorded PID.
  if (serial && sdk) {
    try {
      run(sdk.adb, ['-s', serial, 'emu', 'kill'])
    } catch {
      // Already off.
    }
  }
  if (emu && emu.exitCode === null && emu.signalCode === null) {
    const exited = new Promise<void>((r) => emu!.once('exit', () => r()))
    await Promise.race([exited, sleep(30_000)])
    if (emu.exitCode === null && emu.signalCode === null) {
      console.log(`SIGTERM to emulator PID ${emu.pid}`)
      emu.kill('SIGTERM')
      await Promise.race([exited, sleep(15_000)])
    }
  }
  // 2) Delete the AVD: print the target first, and only if the prefix matches.
  if (avdCreated && avdName && sdk) {
    console.log(`To clean up: ${PREFIX}* test AVDs`)
    if (avdName.startsWith(PREFIX)) {
      try {
        run(sdk.avdmanager, ['delete', 'avd', '-n', avdName])
      } catch (e) {
        // The original command may contain the SDK path (user folder), so only the exit code is logged.
        console.log(`Failed to delete the AVD: exit ${(e as { status?: unknown }).status ?? '?'}`)
      }
    }
  }
  tunnel?.close()
  if (startedAdbServer && sdk) run(sdk.adb, ['kill-server'])
}, 120_000)

/** Among newly appeared serials, finds the device whose AVD name is ours and waits for it to boot (other devices are only read). */
async function booted(adb: AdbClient, before: Set<string>, name: string, child: ChildProcess): Promise<string> {
  const checked = new Set<string>()
  const deadline = Date.now() + 8 * 60_000
  while (!serial) {
    if (Date.now() > deadline) throw new Error('The emulator did not appear in adb')
    if (child.exitCode !== null) throw new Error(`The emulator ended first (code ${child.exitCode})`)
    for (const d of await adb.devices()) {
      if (before.has(d.serial) || d.state !== 'device' || checked.has(d.serial)) continue
      if ((await adb.avdName(d.serial)) === name) serial = d.serial
      else checked.add(d.serial)
    }
    if (!serial) await sleep(3000)
  }
  while ((await adb.shell(serial, 'getprop sys.boot_completed')).trim() !== '1') {
    if (Date.now() > deadline) throw new Error('The emulator did not finish booting')
    await sleep(3000)
  }
  return serial
}

/** Types Korean into the search field of the Settings app and reads the text shown on screen. */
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
    if (Date.now() > opened) throw new Error(`No search field: ${screen.match(/text="[^"]+"/g)?.join(' ')}`)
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
  // Selects from the start and cuts. Only text copied on the device is reported.
  session.key(122, true)
  await sleep(500)
  await adb.shell(serial, 'input keyevent 277')
  const cut = Date.now() + 10_000
  while (copied.length === 0 && Date.now() < cut) await sleep(200)
  expect(copied).toEqual(['안녕하세요 o'])
}

test(
  'starts an emulator, receives scrcpy video key packets and sends touches',
  async (ctx) => {
    if (skipReason || !sdk) {
      console.log(`Skipped: ${skipReason}`)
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
    console.log(`Emulator started (${PREFIX}*), PID ${emu.pid}`)

    serial = await booted(adb, before, avdName, emu)
    console.log('Boot finished')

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
      // Observes the keyframe interval (whether the 2-second setting took effect): receives for 7 more seconds and prints the key packet times.
      await sleep(7000)
      const keys = packets.filter((p) => p.kind === 'key').map((p) => p.at)
      console.log(
        `Video ${session.width}x${session.height}, ${packets.length} packets, key times (ms): ${keys.join(', ')}`,
      )
      expect(ended).toBe(false)

      await checkTyping(adb, serial, session)
    } finally {
      session.close()
    }
  },
  12 * 60_000,
)
