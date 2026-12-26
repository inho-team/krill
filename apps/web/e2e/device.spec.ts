import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { E2E_EXT_URL, E2E_PORT, E2E_TOKEN, E2E_URL } from './real-env.js'

// e2e for a real device pane (PITTER_E2E_HOST=macbook PITTER_E2E_DEVICE=1). Creates a test simulator krill-conf-sim-* on this Mac,
// opens it in a Pitter tab, presses where the Settings icon is, checks that the screen changes and returns home. Only that simulator is deleted at the end.
// With PITTER_E2E_ANDROID=1 it also creates and starts a test AVD krill-conf-avd-*, makes the same checks and shuts it down (orca emulator.shutdown, or adb reboot -p if refused).
// If there is not enough disk space for a new AVD (about 7 GB), set PITTER_E2E_AVD_FROM to the name of a stopped AVD. That AVD is cloned and the original is not touched.
// The real server (real-server.ts) lists only devices with the krill-conf- prefix.
const host = process.env.PITTER_E2E_HOST
test.skip(!host || process.env.PITTER_E2E_DEVICE !== '1', 'Skipped without PITTER_E2E_HOST and PITTER_E2E_DEVICE=1')
// Simulators and AVDs have to be created directly with simctl and avdmanager, so this runs only on this Mac (macbook).
test.skip(host !== 'macbook', 'Runs only on this Mac (macbook), where test devices can be created')
test.describe.configure({ mode: 'serial' })
test.use({ screenshot: 'only-on-failure' })

const SIM_PREFIX = 'krill-conf-sim-'
const AVD_PREFIX = 'krill-conf-avd-'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const simctl = (...args: string[]) =>
  execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

let simName = ''
let simUdid = ''

/** Creates a test simulator from an iPhone 17 Pro (or another iPhone if missing) and the newest iOS runtime. */
function createSim(): void {
  const list = JSON.parse(simctl('list', '-j', 'devicetypes', 'runtimes')) as {
    devicetypes: { name: string; identifier: string }[]
    runtimes: { identifier: string; isAvailable: boolean; version: string }[]
  }
  const type =
    list.devicetypes.find((t) => t.name === 'iPhone 17 Pro') ??
    list.devicetypes.find((t) => t.name.startsWith('iPhone'))
  const runtime = list.runtimes
    .filter((r) => r.isAvailable && r.identifier.includes('.iOS-'))
    .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0]
  if (!type || !runtime) throw new Error('No iPhone device type or iOS runtime')
  simName = `${SIM_PREFIX}${randomBytes(4).toString('hex')}`
  simUdid = simctl('create', simName, type.identifier, runtime.identifier).trim()
}

test.beforeAll(() => createSim())

test.afterAll(() => {
  if (!simUdid) return
  // Prints the target before deleting, and deletes only when the prefix matches (the udid is not printed).
  console.log(`Cleanup target: ${SIM_PREFIX}* test simulators`)
  if (!simName.startsWith(SIM_PREFIX)) return
  try {
    simctl('shutdown', simUdid)
  } catch {
    // Already off.
  }
  simctl('delete', simUdid)
})

/** Brightness values of the canvas reduced to 32×64 cells, without the top 8% (the status bar clock). */
async function screenGrid(canvas: Locator): Promise<number[]> {
  return await canvas.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext('2d')!
    const { width: w, height: h } = el
    const d = ctx.getImageData(0, 0, w, h).data
    const out: number[] = []
    for (let gy = 0; gy < 64; gy++) {
      const y = Math.floor(h * (0.08 + (0.92 * (gy + 0.5)) / 64))
      for (let gx = 0; gx < 32; gx++) {
        const x = Math.floor((w * (gx + 0.5)) / 32)
        const i = (y * w + x) * 4
        out.push((d[i]! * 3 + d[i + 1]! * 6 + d[i + 2]!) / 10)
      }
    }
    return out
  })
}

/** Share of cells whose brightness differs strongly (by more than 32) between two screens. */
function changed(a: number[], b: number[]): number {
  let n = 0
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 32) n++
  return n / a.length
}

/** Waits until the screen is nearly still for 4 seconds and mostly not black (boot logo, animation and widget drawing done). */
async function stableGrid(canvas: Locator, timeout = 60_000, allowDark = false): Promise<number[]> {
  const end = Date.now() + timeout
  let prev = await screenGrid(canvas)
  let calm = 0
  while (Date.now() < end) {
    await sleep(2000)
    const cur = await screenGrid(canvas)
    const dark = cur.filter((v) => v < 24).length / cur.length
    calm = changed(prev, cur) < 0.01 && (allowDark || dark < 0.6) ? calm + 1 : 0
    if (calm >= 2) return cur
    prev = cur
  }
  throw new Error('The screen does not settle')
}

async function tapAt(page: Page, canvas: Locator, x: number, y: number): Promise<void> {
  const c = (await canvas.boundingBox())!
  await page.mouse.click(c.x + c.width * x, c.y + c.height * y)
}

/** Waits until the device tab is live and the canvas has a picture. */
async function liveCanvas(page: Page): Promise<Locator> {
  const pane = page.locator('[data-device-pane]').last()
  await expect(pane.locator('[data-device-state="live"]')).toBeVisible({ timeout: 180_000 })
  const canvas = pane.locator('canvas')
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width), { timeout: 30_000 }).toBeGreaterThan(0)
  return canvas
}

/** Home → press the Settings icon position → the screen changes → home button → back to the first screen. */
async function tapSettingsAndHome(page: Page, canvas: Locator, settings: { x: number; y: number }) {
  const pane = page.locator('[data-device-pane]').last()
  await pane.getByRole('button', { name: 'Home' }).click()
  const home = await stableGrid(canvas, 120_000)
  await tapAt(page, canvas, settings.x, settings.y)
  await expect.poll(async () => changed(home, await screenGrid(canvas)), { timeout: 30_000 }).toBeGreaterThan(0.2)
  // On a new simulator the first launch of an app is slow. Presses home after the app is fully up.
  await stableGrid(canvas)
  // A freshly created simulator has ignored the home button right after its first boot without an error (measured; it worked some ten seconds later).
  // So it presses again every 5 seconds until the home screen returns.
  const end = Date.now() + 60_000
  for (;;) {
    await pane.getByRole('button', { name: 'Home' }).click()
    await sleep(5000)
    const diff = changed(home, await screenGrid(canvas))
    if (diff < 0.1) break
    if (Date.now() > end)
      throw new Error(`Not on the home screen after the home button (share of differing cells ${diff})`)
  }
}

/** Kinds of frames received over the device connection (first byte: 1 JPEG, 2-4 H.264). Call before opening the page. */
function frameKinds(page: Page): Set<number> {
  const kinds = new Set<number>()
  page.on('websocket', (ws) => {
    if (!ws.url().includes('/device-ws')) return
    ws.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string' && payload.length > 16) kinds.add(payload[0]!)
    })
  })
  return kinds
}

// On the first screen of an iPhone 17 Pro (iOS 27), the Settings icon is at the right end of the third row.
const IOS_SETTINGS = { x: 0.845, y: 0.485 }

test('desktop opens the test simulator, tap changes the screen and Home returns', async ({ page }) => {
  test.setTimeout(8 * 60_000)
  const kinds = frameKinds(page)
  await page.goto(E2E_URL)
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /New simulator/ }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a device' })
  await picker.getByRole('button', { name: new RegExp(simName) }).click({ timeout: 30_000 })
  await expect(picker).toBeHidden()
  const canvas = await liveCanvas(page)
  // The first boot of a new simulator is long. The boot screen is still too, so the home screen after boot is the baseline.
  await promisify(execFile)('xcrun', ['simctl', 'bootstatus', simUdid], { timeout: 300_000 })
  await tapSettingsAndHome(page, canvas, IOS_SETTINGS)
  // Drawn only with H.264, without falling back to JPEG.
  expect([...kinds].sort()).toEqual([2, 3, 4])
  if (process.env.PITTER_SHOTS) await page.screenshot({ path: `${process.env.PITTER_SHOTS}/device-ios.png` })
})

test.describe('phone', () => {
  let ctx: BrowserContext
  let phone: Page
  test.beforeAll(async ({ browser }) => {
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
    phone = await ctx.newPage()
  })
  test.afterAll(async () => await ctx.close())

  test('phone opens the same simulator at phone size and taps', async () => {
    test.setTimeout(3 * 60_000)
    const r = await fetch(`http://127.0.0.1:${E2E_PORT}/api/v1/remote/code`, {
      method: 'POST',
      headers: { authorization: `Bearer ${E2E_TOKEN}` },
    })
    const { code } = (await r.json()) as { code: string }
    await phone.goto(`${E2E_EXT_URL}/pair?code=${code}`)
    await phone.getByLabel('Name of this phone').fill('E2E phone')
    await phone.getByRole('button', { name: 'Add this phone' }).click()
    await expect(phone.getByRole('heading', { name: 'Bots' })).toBeVisible({ timeout: 20_000 })
    await phone.goto(`${E2E_EXT_URL}/?lang=en`)
    await phone.getByRole('button', { name: 'Spaces' }).click()
    const wt = phone.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()
    await expect(wt).toBeVisible({ timeout: 20_000 })
    await wt.getByRole('button', { name: 'New tab' }).click()
    await phone.getByRole('menuitem', { name: /New simulator/ }).click()
    const sheet = phone.getByRole('dialog', { name: 'Choose a device' })
    const item = sheet.getByRole('menuitem', { name: new RegExp(simName) })
    await expect(item).toBeVisible({ timeout: 30_000 })
    // Notices from the orca in daily use (usage limits and so on) can cover the sheet items at the bottom of the phone screen, so close them first (measured).
    for (const alert of await phone.getByRole('alert').all())
      await alert
        .getByRole('button', { name: 'Dismiss' })
        .click()
        .catch(() => undefined)
    await item.click({ timeout: 30_000 })
    const canvas = await liveCanvas(phone)
    const box = (await canvas.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    await tapSettingsAndHome(phone, canvas, IOS_SETTINGS)
  })
})

// ── Android(PITTER_E2E_ANDROID=1) ──

type Sdk = { root: string; adb: string; emulator: string; avdmanager: string; image: string }

/** Looks for a usable SDK in ANDROID_HOME, /opt/homebrew/share/android-commandlinetools and ~/Library/Android/sdk, in that order. */
function findSdk(): Sdk | undefined {
  const roots = [
    process.env.ANDROID_HOME,
    '/opt/homebrew/share/android-commandlinetools',
    join(homedir(), 'Library/Android/sdk'),
  ].filter((r): r is string => !!r)
  for (const root of roots) {
    const adb = join(root, 'platform-tools/adb')
    const emulator = join(root, 'emulator/emulator')
    const avdmanager = [
      join(root, 'cmdline-tools/latest/bin/avdmanager'),
      join(root, 'cmdline-tools/bin/avdmanager'),
    ].find(existsSync)
    const base = join(root, 'system-images')
    let image: string | undefined
    if (existsSync(base))
      for (const api of readdirSync(base).sort().reverse())
        for (const tag of readdirSync(join(base, api)))
          if (!image && existsSync(join(base, api, tag, 'arm64-v8a'))) image = `system-images;${api};${tag};arm64-v8a`
    if (existsSync(adb) && existsSync(emulator) && avdmanager && image)
      return { root, adb, emulator, avdmanager, image }
  }
  return undefined
}

test.describe('android', () => {
  test.skip(process.env.PITTER_E2E_ANDROID !== '1', 'Skipped without PITTER_E2E_ANDROID=1')
  let sdk: Sdk | undefined
  let avdName = ''
  let emu: ChildProcess | undefined
  let serial = ''
  const env = () => ({ ...process.env, ANDROID_HOME: sdk!.root, ANDROID_SDK_ROOT: sdk!.root })
  const run = (bin: string, args: string[], input?: string) =>
    execFileSync(bin, args, { encoding: 'utf8', env: env(), input, stdio: ['pipe', 'pipe', 'pipe'] })

  test.beforeAll(async () => {
    test.setTimeout(10 * 60_000)
    sdk = findSdk()
    if (!sdk) throw new Error('No usable Android SDK (adb, emulator, avdmanager, arm64 image)')
    const before = new Set(
      run(sdk.adb, ['devices'])
        .split('\n')
        .slice(1)
        .map((l) => l.split('\t')[0])
        .filter(Boolean),
    )
    avdName = `${AVD_PREFIX}${randomBytes(4).toString('hex')}`
    const avds = join(homedir(), '.android/avd')
    const from = process.env.PITTER_E2E_AVD_FROM
    if (from) {
      // It is an APFS clone, so it only uses space for what changes.
      execFileSync('cp', ['-cR', join(avds, `${from}.avd`), join(avds, `${avdName}.avd`)])
      const ini = readFileSync(join(avds, `${from}.ini`), 'utf8')
      writeFileSync(join(avds, `${avdName}.ini`), ini.replaceAll(`${from}.avd`, `${avdName}.avd`))
    } else run(sdk.avdmanager, ['create', 'avd', '-n', avdName, '-k', sdk.image], 'no\n')
    // Starts as a device with a keyboard, like AVDs made by Android Studio, so that Pitter attaches a keyboard (UHID).
    const config = join(avds, `${avdName}.avd/config.ini`)
    const kept = readFileSync(config, 'utf8')
      .split('\n')
      .filter((l) => l && !/^(hw\.keyboard|AvdId|avd\.ini\.displayname) *=/.test(l))
    writeFileSync(config, [...kept, 'hw.keyboard=yes', `AvdId=${avdName}`, ''].join('\n'))
    emu = spawn(sdk.emulator, ['-avd', avdName, '-no-window', '-no-audio', '-no-snapshot'], {
      stdio: 'ignore',
      env: env(),
    })
    console.log(`Starting emulator (${AVD_PREFIX}*), PID ${emu.pid}`)
    const deadline = Date.now() + 8 * 60_000
    while (!serial) {
      if (Date.now() > deadline) throw new Error('The emulator did not appear in adb')
      for (const line of run(sdk.adb, ['devices']).split('\n').slice(1)) {
        const [s, state] = line.split('\t')
        if (!s || before.has(s) || state !== 'device') continue
        if (run(sdk.adb, ['-s', s, 'emu', 'avd', 'name']).split(/\r?\n/)[0]?.trim() === avdName) serial = s
      }
      if (!serial) await sleep(3000)
    }
    while (run(sdk.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed']).trim() !== '1') {
      if (Date.now() > deadline) throw new Error('The emulator did not finish booting')
      await sleep(3000)
    }
    // Keeps the not-responding dialog of a slow, freshly started device from covering the screen.
    run(sdk.adb, ['-s', serial, 'shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1'])
  })

  test.afterAll(async () => {
    test.setTimeout(3 * 60_000)
    if (emu && emu.exitCode === null && emu.signalCode === null) {
      if (serial)
        try {
          run(sdk!.adb, ['-s', serial, 'emu', 'kill'])
        } catch {
          // Already off.
        }
      const exited = new Promise<void>((r) => emu!.once('exit', () => r()))
      await Promise.race([exited, sleep(30_000)])
      if (emu.exitCode === null && emu.signalCode === null) {
        console.log(`SIGTERM to emulator PID ${emu.pid}`)
        emu.kill('SIGTERM')
        await Promise.race([exited, sleep(15_000)])
      }
    }
    if (avdName && sdk) {
      console.log(`Cleanup target: ${AVD_PREFIX}* test AVDs`)
      if (avdName.startsWith(AVD_PREFIX)) run(sdk.avdmanager, ['delete', 'avd', '-n', avdName])
    }
  })

  test('desktop opens the test AVD, H.264 frames change on swipe, Home returns, shut down powers off', async ({
    page,
  }) => {
    test.setTimeout(5 * 60_000)
    await page.goto(E2E_URL)
    await page.getByRole('button', { name: 'New tab', exact: true }).click()
    await page.getByRole('menuitem', { name: /New simulator/ }).click()
    const picker = page.getByRole('dialog', { name: 'Choose a device' })
    await picker.getByRole('button', { name: new RegExp(avdName) }).click({ timeout: 30_000 })
    const canvas = await liveCanvas(page)
    const pane = page.locator('[data-device-pane]').last()
    await pane.getByRole('button', { name: 'Home' }).click()
    // The Android home screen has a dark background.
    const home = await stableGrid(canvas, 120_000, true)
    // Dragging up from an empty spot on the home screen opens the app drawer (it changes only if H.264 deltas are really decoded and drawn).
    // The launcher of a freshly started AVD sometimes ignores the first drag (measured), so drag up to three times if the screen does not change.
    const c = (await canvas.boundingBox())!
    let moved = 0
    for (let attempt = 0; attempt < 3 && moved <= 0.2; attempt++) {
      await page.mouse.move(c.x + c.width / 2, c.y + c.height * 0.6)
      await page.mouse.down()
      for (let i = 1; i <= 10; i++) {
        await page.mouse.move(c.x + c.width / 2, c.y + c.height * (0.6 - i * 0.045))
        await sleep(16)
      }
      await page.mouse.up()
      const end = Date.now() + 8_000
      while (Date.now() < end && (moved = changed(home, await screenGrid(canvas))) <= 0.2) await sleep(500)
    }
    expect(moved).toBeGreaterThan(0.2)
    const drawer = await stableGrid(canvas, 30_000, true)
    await pane.getByRole('button', { name: 'Home' }).click()
    // The launcher of a new AVD adds dock icons for the first few minutes, which changes the home layout (measured). So check that the drawer is gone rather than that it matches the first home screen.
    await expect.poll(async () => changed(drawer, await screenGrid(canvas)), { timeout: 15_000 }).toBeGreaterThan(0.2)
    // Characters typed on the keyboard go through the keyboard attached to the device (UHID). Reads the text typed in the Settings search field back from the device.
    const shell = (...args: string[]) => run(sdk!.adb, ['-s', serial, 'shell', ...args])
    shell('am', 'start', '-a', 'android.settings.APP_SEARCH_SETTINGS')
    await expect.poll(() => shell('dumpsys', 'input_method'), { timeout: 60_000 }).toContain('mInputShown=')
    await stableGrid(canvas, 60_000, true)
    await tapAt(page, canvas, 0.5, 0.09)
    await page.keyboard.type('Wi', { delay: 80 })
    await expect
      .poll(() => shell('uiautomator dump /data/local/tmp/ui.xml >/dev/null; cat /data/local/tmp/ui.xml'), {
        timeout: 60_000,
        intervals: [3000],
      })
      .toMatch(/text="Wi"[^>]*class="android.widget.(EditText|AutoCompleteTextView)"/)
    expect(shell('dumpsys', 'input')).toMatch(/scrcpy/i)
    if (process.env.PITTER_SHOTS) await page.screenshot({ path: `${process.env.PITTER_SHOTS}/device-android.png` })
    // Shutdown: after a two-press confirmation the emulator process must end (if orca refuses because it cannot find the SDK, adb reboot -p turns it off).
    await pane.getByRole('button', { name: 'Shut down', exact: true }).click()
    await pane.getByRole('button', { name: 'Shut down now' }).click()
    const exited = new Promise<void>((r) => (emu!.exitCode !== null ? r() : emu!.once('exit', () => r())))
    await Promise.race([exited, sleep(90_000)])
    expect(emu!.exitCode !== null || emu!.signalCode !== null).toBe(true)
  })
})
