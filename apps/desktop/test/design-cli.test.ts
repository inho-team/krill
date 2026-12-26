import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DesignReport } from '@pitter/protocol'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { startSite } from './site.js'

// 빌드한 pitter 명령으로 빌드한 앱에서 화면을 검사한다.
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
/** PNG 머리에 적힌 크기. */
const pixels = (file: string) => {
  const b = readFileSync(file)
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

test('주소를 두 크기로 검사하고, 고친 뒤 견준다', async () => {
  const [before, after] = [join(userData, 'before'), join(userData, 'after')]
  const first = await pitter(`${site.url}/design-bad`, '--out', before).done
  expect(first).toMatchObject({ code: 1, err: '' })
  expect(first.out).toMatch(/^errors \d+ · warnings \d+ · notes \d+ · could not judge 0\nConditions: 1440×900, 390×844/)
  const r = report(before)
  expect(new Set(r.groups.map((g) => g.rule)).size).toBe(7)
  expect(r.groups.find((g) => g.rule === 'contrast')).toMatchObject({ sizes: ['1440x900', '390x844'], count: 1 })
  // 화면 배율만큼 큰 사진이다.
  const [w, h] = pixels(join(before, '390x844.png'))
  expect(w! / h!).toBeCloseTo(390 / 844, 2)
  expect(pixels(join(before, '1440x900.png'))[0]! / w!).toBeCloseTo(1440 / 390, 2)
  expect(await spaces()).toEqual([])

  const again = await pitter(`${site.url}/design-bad`, '--out', after, '--against', join(before, 'check.json')).done
  expect(again.out).toMatch(new RegExp(`^fixed 0 · left ${r.groups.length} · new 0\n`))
  expect(report(after)).toEqual(r)
}, 60_000)

test('정상 페이지는 0이고, 열지 못하면 이유를 알린다', async () => {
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

test('이미 연 페이지는 그 상태로 재고 크기를 되돌린다', async () => {
  const id = await app.evaluate(async (_e, url) => {
    const s = globalThis.pitterAgents.create({ name: '조사' })
    const run = globalThis.pitterAgents.start(s.id)
    await globalThis.pitterAgents.act(run.id, { open: url })
    // 검사하지 않는 페이지다.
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
  expect(await spaces()).toEqual(['조사'])
  await app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)
}, 60_000)

test('명령이 꺼지면 검사를 멈추고 공간을 지운다', async () => {
  const { child, done } = pitter(`${site.url}/design-good`, '--wait-for', 'text=오지 않는 글')
  await vi.waitFor(async () => expect(await spaces()).toEqual(['UI 검사']), 10_000)
  child.kill('SIGTERM')
  await done
  await vi.waitFor(async () => expect(await spaces()).toEqual([]), 5000)
}, 30_000)
