import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CliCaptureMenu, CliCaptureScreens, type MenuLine } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// Captures Pitter screens in the built app with the built pitter command.
const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))
let app: ElectronApplication
let userData: string

beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'pitter-capture-test-'))
  app = await electron.launch({
    args: [at('../out/main.mjs')],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  const win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  // Record anything that would touch the user's screen.
  await app.evaluate(({ app: a, BrowserWindow, Menu }) => {
    const touched: string[] = []
    Object.assign(globalThis, { touched })
    const watch = (o: object, name: string, keys: string[]) => {
      for (const k of keys) {
        const target = o as Record<string, (...v: unknown[]) => unknown>
        const was = target[k]!
        target[k] = function (this: unknown, ...v: unknown[]) {
          touched.push(`${name}.${k}`)
          return was.apply(this, v)
        }
      }
    }
    watch(a, 'app', ['focus', 'show'])
    watch(BrowserWindow.prototype, 'window', ['show', 'focus', 'moveTop'])
    watch(Menu.prototype, 'menu', ['popup'])
  })
})
afterAll(async () => {
  await app?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 60_000)

function pitter(...argv: string[]) {
  const child = spawn(process.execPath, [at('../out/cli/pitter.mjs'), 'capture', ...argv], {
    cwd: userData,
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_CONNECTION: '', KRILL_CONNECTION: '' },
  })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (err += d))
  const done = new Promise<{ code: number | null; out: string; err: string }>((r) =>
    child.once('close', (code) => r({ code, out, err })),
  )
  return { child, done }
}
const spaces = () => app.evaluate(() => globalThis.pitterBrowser.snapshot().spaces.map((s) => s.name))
const touched = () => app.evaluate(() => (globalThis as unknown as { touched: string[] }).touched)
/** Aspect ratio and number of colors, read with the app's decoder. */
const look = (file: string) =>
  app.evaluate(({ nativeImage }, png) => {
    const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'))
    const bits = image.toBitmap()
    const colors = new Set<number>()
    for (let i = 0; i + 4 <= bits.length && colors.size < 50; i += 4 * 97) colors.add(bits.readUInt32LE(i))
    return { ratio: image.getSize().width / image.getSize().height, colors: colors.size }
  }, readFileSync(file).toString('base64'))

test('captures every listed screen and leaves the window of the user alone', async () => {
  const { screens } = CliCaptureScreens.parse(JSON.parse((await pitter('screens', '--json').done).out))
  expect(screens.length).toBeGreaterThan(10)
  const keep = process.env.PITTER_SHOTS ?? userData
  for (const [i, s] of screens.entries()) {
    const lang = i % 2 ? 'en' : 'ko'
    const file = join(keep, `${s.id}.png`)
    expect(await pitter('shot', s.id, '--lang', lang, '--out', file).done, s.id).toMatchObject({ code: 0, err: '' })
    const seen = await look(file)
    expect(seen.ratio, s.id).toBeCloseTo(s.size.width / s.size.height, 1)
    expect(seen.colors, s.id).toBeGreaterThan(5)
  }
  expect(await touched()).toEqual([])
  expect(await spaces()).toEqual([])
}, 180_000)

test('takes several pictures through steps and names a failed step by number', async () => {
  const steps = (list: object[]) => {
    const file = join(userData, 'steps.json')
    writeFileSync(file, JSON.stringify(list))
    return file
  }
  const next = { do: 'click', target: 'loc=css:.settings-links > div:last-child button:last-child' }
  const file = steps([{ do: 'screenshot' }, next, { do: 'screenshot' }])
  const ok = await pitter('shot', 'settings', '--steps', file, '--theme', 'light', '--out', 'two', '--json').done
  expect(ok).toMatchObject({ code: 0, err: '' })
  const { shots } = JSON.parse(ok.out) as { shots: { file: string; at: number }[] }
  expect(shots.map((s) => s.file.slice(-6))).toEqual(['01.png', '02.png'])
  expect(shots[1]!.at).toBeGreaterThan(shots[0]!.at)
  expect(readFileSync(shots[0]!.file).equals(readFileSync(shots[1]!.file))).toBe(false)

  steps([{ do: 'screenshot' }, { do: 'click', target: 'text=no such text', timeout: 500 }])
  const bad = await pitter('shot', 'home', '--steps', file, '--out', 'bad.png').done
  expect(bad).toMatchObject({ code: 2, err: expect.stringContaining('must be a folder') })
  steps([{ do: 'click', target: 'text=no such text', timeout: 500 }])
  expect(await pitter('shot', 'home', '--steps', file, '--out', 'bad.png').done).toMatchObject({
    code: 1,
    err: expect.stringContaining('Stopped at step 1 (click)'),
  })
  expect(await spaces()).toEqual([])
}, 90_000)

test('reads menus as text without showing them, and role-only items have labels', async () => {
  const all = (items: MenuLine[]): MenuLine[] => items.flatMap((i) => [i, ...all(i.items ?? [])])
  for (const which of ['app', 'tray', 'page']) {
    const r = await pitter('menu', which, '--json').done
    expect(r).toMatchObject({ code: 0, err: '' })
    const lines = all(CliCaptureMenu.parse(JSON.parse(r.out)).menu)
    expect(lines.filter((l) => !l.label)).toEqual([])
    if (which === 'app') {
      // Matches the real menu of the running app.
      const real = await app.evaluate(({ Menu }) => {
        const walk = (m: Electron.Menu): string[] =>
          m.items.flatMap((i) => (i.type === 'separator' ? [] : [i.label, ...(i.submenu ? walk(i.submenu) : [])]))
        return walk(Menu.getApplicationMenu()!)
      })
      const lang = real.includes('파일') ? 'ko' : 'en'
      const same = await pitter('menu', 'app', '--lang', lang, '--json').done
      expect(all(CliCaptureMenu.parse(JSON.parse(same.out)).menu).map((l) => l.label)).toEqual(real)
    }
  }
  expect(await touched()).toEqual([])
}, 60_000)

test('stops the capture and removes the space when the command is killed', async () => {
  const file = join(userData, 'wait.json')
  writeFileSync(file, JSON.stringify([{ do: 'waitForText', text: 'text that never comes', timeout: 30_000 }]))
  const { child, done } = pitter('shot', 'home', '--steps', file)
  await vi.waitFor(async () => expect(await spaces()).toEqual(['Capture: Home']), 10_000)
  child.kill('SIGTERM')
  await done
  await vi.waitFor(async () => expect(await spaces()).toEqual([]), 5000)
}, 30_000)
