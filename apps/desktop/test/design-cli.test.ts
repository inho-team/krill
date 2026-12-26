import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DesignReport } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { startSite } from './site.js'

// Checks screens in the built app with the built pitter command.
const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))
let app: ElectronApplication
let userData: string
let site: Awaited<ReturnType<typeof startSite>>

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'pitter-design-test-'))
  app = await electron.launch({
    args: [at('../out/main.mjs')],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  const win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

function pitter(...argv: string[]) {
  const child = spawn(process.execPath, [at('../out/cli/pitter.mjs'), 'design', 'check', ...argv], {
    cwd: at('.'),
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
const report = (dir: string) => DesignReport.parse(JSON.parse(readFileSync(join(dir, 'check.json'), 'utf8')))
/** The size written in the PNG header. */
const pixels = (file: string) => {
  const b = readFileSync(file)
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

test('checks an address at two sizes and compares after a fix', async () => {
  const [before, after] = [join(userData, 'before'), join(userData, 'after')]
  const first = await pitter(`${site.url}/design-bad`, '--out', before).done
  expect(first).toMatchObject({ code: 1, err: '' })
  expect(first.out).toMatch(/^errors \d+ · warnings \d+ · notes \d+ · could not judge 0\nConditions: 1440×900, 390×844/)
  const r = report(before)
  expect(new Set(r.groups.map((g) => g.rule)).size).toBe(7)
  expect(r.groups.find((g) => g.rule === 'contrast')).toMatchObject({ sizes: ['1440x900', '390x844'], count: 1 })
  // The picture is larger by the display scale.
  const [w, h] = pixels(join(before, '390x844.png'))
  expect(w! / h!).toBeCloseTo(390 / 844, 2)
  expect(pixels(join(before, '1440x900.png'))[0]! / w!).toBeCloseTo(1440 / 390, 2)
  expect(await spaces()).toEqual([])

  const again = await pitter(`${site.url}/design-bad`, '--out', after, '--against', join(before, 'check.json')).done
  expect(again.out).toMatch(new RegExp(`^fixed 0 · left ${r.groups.length} · new 0\n`))
  expect(report(after)).toEqual(r)
}, 60_000)

test('a correct page has 0 findings, and a page that cannot open says why', async () => {
  const good = await pitter(`${site.url}/design-good`, '--rule', 'contrast,overflow,clip,target,focus,ko-break').done
  expect(good).toMatchObject({
    code: 0,
    out: expect.stringContaining('errors 0 · warnings 0 · notes 0 · could not judge 0'),
  })
  const off = await pitter('http://127.0.0.1:9/', '--json').done
  expect(off.code).toBe(1)
  expect(JSON.parse(off.out)).toMatchObject({ done: false, code: 'navigation_failed' })
  expect(await spaces()).toEqual([])
}, 60_000)

test('measures an already open page as it is and restores its size', async () => {
  const id = await app.evaluate(async (_e, url) => {
    const s = globalThis.pitterAgents.create({ name: 'Research' })
    const run = globalThis.pitterAgents.start(s.id)
    await globalThis.pitterAgents.act(run.id, { open: url })
    // A page that is not checked.
    await globalThis.pitterAgents.act(run.id, { open: `${url}?other` })
    run.end()
    return s.id
  }, `${site.url}/design-stops`)
  const size = () =>
    app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === url)!
          .executeJavaScript('innerWidth + "x" + innerHeight') as Promise<string>,
      `${site.url}/design-stops`,
    )
  const other = (code: string) =>
    app.evaluate(
      ({ webContents }, [url, js]) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === url)!
          .executeJavaScript(js!) as Promise<number>,
      [`${site.url}/design-stops?other`, code],
    )
  await other('window.resized = 0; addEventListener("resize", () => window.resized++); 0')
  const r = await pitter('--space', id, '--page', 'p1', '--json').done
  expect(JSON.parse(r.out)).toMatchObject({ done: true, report: { conditions: { url: `${site.url}/design-stops` } } })
  await vi.waitFor(async () => expect(await size()).toBe('1280x800'))
  expect(await other('window.resized')).toBe(0)
  expect(await spaces()).toEqual(['Research'])
  await app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)
}, 60_000)

test('stops the check and deletes the space when the command dies', async () => {
  const { child, done } = pitter(`${site.url}/design-good`, '--wait-for', 'text=text that never comes')
  await vi.waitFor(async () => expect(await spaces()).toEqual(['UI check']), 10_000)
  child.kill('SIGTERM')
  await done
  await vi.waitFor(async () => expect(await spaces()).toEqual([]), 5000)
}, 30_000)
