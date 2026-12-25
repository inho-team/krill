import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { E2E_EXT_URL, E2E_PORT, E2E_TOKEN, E2E_URL } from './real-env.js'

// 실제 기기 칸 e2e(PITTER_E2E_HOST=macbook PITTER_E2E_DEVICE=1). 이 맥에 시험 시뮬레이터 krill-conf-sim-*를 만들어
// Pitter 탭으로 열고, 설정 아이콘 자리를 눌러 화면이 바뀌는지 본 뒤 홈으로 돌아온다. 끝나면 그 시뮬레이터만 지운다.
// PITTER_E2E_ANDROID=1이면 시험 AVD krill-conf-avd-*도 만들어 띄우고 같은 확인과 끄기(orca emulator.shutdown, 거절되면 adb reboot -p)까지 본다.
// 디스크가 모자라 새 AVD(약 7GB)를 만들 수 없으면 PITTER_E2E_AVD_FROM에 꺼진 AVD 이름을 준다. 그 AVD를 복제해 쓰고 원본은 건드리지 않는다.
// 실제 서버(real-server.ts)는 기기 목록을 krill-conf- 접두어 기기로만 거른다.
const host = process.env.PITTER_E2E_HOST
test.skip(!host || process.env.PITTER_E2E_DEVICE !== '1', 'PITTER_E2E_HOST와 PITTER_E2E_DEVICE=1이 없으면 건너뛴다')
// 시뮬레이터·AVD를 simctl·avdmanager로 직접 만들어야 하므로 이 맥(macbook)에서만 돈다.
test.skip(host !== 'macbook', '시험 기기를 만들 수 있는 이 맥(macbook)에서만 돈다')
test.describe.configure({ mode: 'serial' })
test.use({ screenshot: 'only-on-failure' })

const SIM_PREFIX = 'krill-conf-sim-'
const AVD_PREFIX = 'krill-conf-avd-'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const simctl = (...args: string[]) =>
  execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

let simName = ''
let simUdid = ''

/** iPhone 17 Pro(없으면 다른 iPhone)와 가장 새 iOS 런타임으로 시험 시뮬레이터를 만든다. */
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
  if (!type || !runtime) throw new Error('iPhone 기기 유형 또는 iOS 런타임이 없다')
  simName = `${SIM_PREFIX}${randomBytes(4).toString('hex')}`
  simUdid = simctl('create', simName, type.identifier, runtime.identifier).trim()
}

test.beforeAll(() => createSim())

test.afterAll(() => {
  if (!simUdid) return
  // 지우기 전에 대상을 출력하고, 접두어가 맞을 때만 지운다(udid는 출력하지 않는다).
  console.log(`정리 대상: ${SIM_PREFIX}* 시험 시뮬레이터`)
  if (!simName.startsWith(SIM_PREFIX)) return
  try {
    simctl('shutdown', simUdid)
  } catch {
    // 이미 꺼져 있다.
  }
  simctl('delete', simUdid)
})

/** 캔버스를 32×64 칸으로 줄인 밝기 값. 위 8%(상태 표시줄 시계)는 뺀다. */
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

/** 두 화면에서 밝기가 크게(32 넘게) 다른 칸의 비율. */
function changed(a: number[], b: number[]): number {
  let n = 0
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 32) n++
  return n / a.length
}

/** 화면이 4초 동안 거의 그대로이고 대부분 검지 않을 때까지 기다린다(부팅 로고·애니메이션·위젯 그리기 끝). */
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
  throw new Error('화면이 멈추지 않는다')
}

async function tapAt(page: Page, canvas: Locator, x: number, y: number): Promise<void> {
  const c = (await canvas.boundingBox())!
  await page.mouse.click(c.x + c.width * x, c.y + c.height * y)
}

/** 기기 탭이 live가 되고 캔버스에 그림이 생길 때까지 기다린다. */
async function liveCanvas(page: Page): Promise<Locator> {
  const pane = page.locator('[data-device-pane]').last()
  await expect(pane.locator('[data-device-state="live"]')).toBeVisible({ timeout: 180_000 })
  const canvas = pane.locator('canvas')
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width), { timeout: 30_000 }).toBeGreaterThan(0)
  return canvas
}

/** 홈 → 설정 아이콘 자리 누름 → 화면이 바뀜 → 홈 버튼 → 처음 화면으로 돌아옴. */
async function tapSettingsAndHome(page: Page, canvas: Locator, settings: { x: number; y: number }) {
  const pane = page.locator('[data-device-pane]').last()
  await pane.getByRole('button', { name: 'Home' }).click()
  const home = await stableGrid(canvas, 120_000)
  await tapAt(page, canvas, settings.x, settings.y)
  await expect.poll(async () => changed(home, await screenGrid(canvas)), { timeout: 30_000 }).toBeGreaterThan(0.2)
  // 새 시뮬레이터에서 앱 첫 실행은 느리다. 앱이 다 뜬 뒤에 홈을 누른다.
  await stableGrid(canvas)
  // 갓 만든 시뮬레이터는 첫 부팅 직후 홈 버튼을 받고도(오류 없음) 무시한 적이 있다(실측, 십여 초 뒤에는 먹음).
  // 그래서 홈 화면으로 돌아올 때까지 5초마다 다시 누른다.
  const end = Date.now() + 60_000
  for (;;) {
    await pane.getByRole('button', { name: 'Home' }).click()
    await sleep(5000)
    const diff = changed(home, await screenGrid(canvas))
    if (diff < 0.1) break
    if (Date.now() > end) throw new Error(`홈 버튼 뒤에도 홈 화면이 아니다(다른 칸 비율 ${diff})`)
  }
}

/** 기기 연결로 받은 프레임의 종류(첫 바이트: 1 JPEG, 2~4 H.264). page를 열기 전에 부른다. */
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

// iPhone 17 Pro(iOS 27) 첫 화면에서 설정 아이콘은 셋째 줄 오른쪽 끝에 있다.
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
  // 새로 만든 시뮬레이터는 첫 부팅이 길다. 부팅 화면도 멈춰 있으므로 부팅이 끝난 뒤 홈 화면을 기준으로 삼는다.
  await promisify(execFile)('xcrun', ['simctl', 'bootstatus', simUdid], { timeout: 300_000 })
  await tapSettingsAndHome(page, canvas, IOS_SETTINGS)
  // JPEG로 물러나지 않고 H.264로만 그렸다.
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
    // 실사용 orca의 알림(사용량 한도 등)이 폰 화면 아래 시트 항목을 덮을 수 있어 먼저 닫는다(실측).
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

/** ANDROID_HOME, /opt/homebrew/share/android-commandlinetools, ~/Library/Android/sdk 순서로 쓸 수 있는 SDK를 찾는다. */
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
  test.skip(process.env.PITTER_E2E_ANDROID !== '1', 'PITTER_E2E_ANDROID=1이 없으면 건너뛴다')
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
    if (!sdk) throw new Error('쓸 수 있는 Android SDK(adb·emulator·avdmanager·arm64 이미지)가 없다')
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
      // APFS 복제라 바뀐 만큼만 자리를 쓴다.
      execFileSync('cp', ['-cR', join(avds, `${from}.avd`), join(avds, `${avdName}.avd`)])
      const ini = readFileSync(join(avds, `${from}.ini`), 'utf8')
      writeFileSync(join(avds, `${avdName}.ini`), ini.replaceAll(`${from}.avd`, `${avdName}.avd`))
    } else run(sdk.avdmanager, ['create', 'avd', '-n', avdName, '-k', sdk.image], 'no\n')
    // Android Studio가 만드는 AVD처럼 자판이 있는 기기로 띄운다. 그래야 Pitter가 자판(UHID)을 붙인다.
    const config = join(avds, `${avdName}.avd/config.ini`)
    const kept = readFileSync(config, 'utf8')
      .split('\n')
      .filter((l) => l && !/^(hw\.keyboard|AvdId|avd\.ini\.displayname) *=/.test(l))
    writeFileSync(config, [...kept, 'hw.keyboard=yes', `AvdId=${avdName}`, ''].join('\n'))
    emu = spawn(sdk.emulator, ['-avd', avdName, '-no-window', '-no-audio', '-no-snapshot'], {
      stdio: 'ignore',
      env: env(),
    })
    console.log(`에뮬레이터 시작(${AVD_PREFIX}*), PID ${emu.pid}`)
    const deadline = Date.now() + 8 * 60_000
    while (!serial) {
      if (Date.now() > deadline) throw new Error('에뮬레이터가 adb에 나타나지 않았다')
      for (const line of run(sdk.adb, ['devices']).split('\n').slice(1)) {
        const [s, state] = line.split('\t')
        if (!s || before.has(s) || state !== 'device') continue
        if (run(sdk.adb, ['-s', s, 'emu', 'avd', 'name']).split(/\r?\n/)[0]?.trim() === avdName) serial = s
      }
      if (!serial) await sleep(3000)
    }
    while (run(sdk.adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed']).trim() !== '1') {
      if (Date.now() > deadline) throw new Error('에뮬레이터 부팅이 끝나지 않았다')
      await sleep(3000)
    }
    // 막 켠 기기가 느려서 뜨는 '응답 없음' 창이 화면을 덮지 않게 한다.
    run(sdk.adb, ['-s', serial, 'shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1'])
  })

  test.afterAll(async () => {
    test.setTimeout(3 * 60_000)
    if (emu && emu.exitCode === null && emu.signalCode === null) {
      if (serial)
        try {
          run(sdk!.adb, ['-s', serial, 'emu', 'kill'])
        } catch {
          // 이미 꺼졌다.
        }
      const exited = new Promise<void>((r) => emu!.once('exit', () => r()))
      await Promise.race([exited, sleep(30_000)])
      if (emu.exitCode === null && emu.signalCode === null) {
        console.log(`에뮬레이터 PID ${emu.pid}에 SIGTERM`)
        emu.kill('SIGTERM')
        await Promise.race([exited, sleep(15_000)])
      }
    }
    if (avdName && sdk) {
      console.log(`정리 대상: ${AVD_PREFIX}* 시험 AVD`)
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
    // Android 홈 화면은 어두운 배경이다.
    const home = await stableGrid(canvas, 120_000, true)
    // 홈 화면 빈 곳에서 위로 끌면 앱 서랍이 열린다(H.264 delta가 실제로 풀려 그려져야 바뀐다).
    // 새로 켠 AVD의 런처는 첫 끌기를 무시할 때가 있어(실측) 화면이 안 바뀌면 세 번까지 다시 끈다.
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
    // 새 AVD의 런처는 처음 몇 분 동안 독 아이콘을 더 넣어 홈 배치가 바뀐다(실측). 처음 홈과 같은지 대신 서랍에서 벗어났는지 본다.
    await expect.poll(async () => changed(drawer, await screenGrid(canvas)), { timeout: 15_000 }).toBeGreaterThan(0.2)
    // 자판에서 친 글자는 기기에 붙인 자판(UHID)으로 들어간다. 설정 앱의 찾기 칸에 친 글을 기기에서 읽는다.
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
    // 끄기: 두 번 눌러 확인하면 에뮬레이터 프로세스가 끝나야 한다(orca가 SDK를 못 찾아 거절하면 adb reboot -p로 끈다).
    await pane.getByRole('button', { name: 'Shut down', exact: true }).click()
    await pane.getByRole('button', { name: 'Shut down now' }).click()
    const exited = new Promise<void>((r) => (emu!.exitCode !== null ? r() : emu!.once('exit', () => r())))
    await Promise.race([exited, sleep(90_000)])
    expect(emu!.exitCode !== null || emu!.signalCode !== null).toBe(true)
  })
})
