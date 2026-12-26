import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { judge } from '@pitter/design'
import { DESIGN_RULES, type DesignSize, type Measured } from '@pitter/protocol'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'
import { startSite } from './site.js'

// Measures pages with planted problems in the real Chromium of the built app.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
const SIZE = { width: 1280, height: 800 }
let app: ElectronApplication
let userData: string
let site: Awaited<ReturnType<typeof startSite>>

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'pitter-design-test-'))
  app = await electron.launch({
    // To see whether emulation was undone, the system's Reduce Motion must not be followed. GitHub's Macs have it on.
    args: [main, '--force-prefers-no-reduced-motion'],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  app.context().on('dialog', () => {})
  const win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

async function open(path: string) {
  const { id, run } = await app.evaluate(() => {
    const s = globalThis.pitterAgents.create({ name: 'Check test' })
    return { id: s.id, run: globalThis.pitterAgents.start(s.id).id }
  })
  onTestFinished(() => app.evaluate((_e, i) => globalThis.pitterAgents.finish(i).catch(() => {}), id))
  await app.evaluate((_e, a) => globalThis.pitterAgents.act(a.run, { open: a.url }), { run, url: site.url + path })
  const measure = (size: DesignSize = SIZE, focus = true): Promise<Measured> =>
    app.evaluate((_e, a) => globalThis.pitterAgents.measure(a.run, 'p1', a.size, a.focus), { run, size, focus })
  /** Runs directly in the page so it can also read what the agent's evaluate refuses. */
  const read = (code: string): Promise<unknown> =>
    app.evaluate(
      ({ webContents }, a) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === a.url)!
          .executeJavaScript(a.code),
      { url: site.url + path, code },
    )
  return { measure, read }
}
const palette = ['#222222', '#ffffff', '#eeeeee', '#777777', '#aaaaaa', '#0044cc', '#000000', '#fefefe', '#bbccff']
const found = (m: Measured) =>
  judge(m, { rules: [...DESIGN_RULES], palette }).findings.map((f) => `${f.rule} ${f.selector} ${f.value}`)

test('finds only the planted problems, and the same ones when measured again', async () => {
  const s = await open('/design-bad')
  const first = await s.measure()
  expect(found(first).sort()).toEqual([
    expect.stringMatching(/^clip div\.cut horizontal \d+px$/),
    'contrast p.dim 2.32:1',
    'focus button.bare no change',
    expect.stringMatching(/^ko-break h2\.narrow \S+\/\S+$/),
    expect.stringMatching(/^overflow div\.wide \d+\/\d+$/),
    'target div.dots > button:nth-of-type(1) 14×14',
    'target div.dots > button:nth-of-type(2) 14×14',
    'token div.odd #ff00aa',
  ])
  for (let i = 0; i < 4; i++) expect(await s.measure()).toEqual(first)
})

test('does not report similar but correct things', async () => {
  const m = await (await open('/design-good')).measure()
  expect(found(m)).toEqual([])
  expect(m.skipped).toEqual({ frames: 0, canvas: 0, nodes: 0, focus: false })
  expect(judge(m, { rules: [...DESIGN_RULES], palette }).unknown.contrast).toBe(0)
  const text = JSON.stringify(m)
  for (const gone of ['접힌 글', '비치는 글', '들리는 글', 'hunter']) expect(text).not.toContain(gone)
  // Covered text keeps only the declared color and is not measured as text.
  expect(m.nodes.find((n) => n.text === '덮인 글')?.color).toBeUndefined()
  expect(m.nodes.find((n) => n.text === '위의 글')?.color).toBe('rgb(34, 34, 34)')
})

test('leaves out text behind a full-screen veil and counts partly covered text as unknown', async () => {
  const m = await (await open('/design-veil')).measure()
  const at = (text: string) => m.nodes.find((n) => n.text === text)
  expect(at('막 뒤의 글')?.color).toBeUndefined()
  expect(at('창의 글')).toMatchObject({ grounds: ['rgb(255, 255, 255)'] })
  expect(at('일부만 덮인 글')!.grounds).toBe('unknown')
  expect(judge(m, { rules: ['contrast'], palette }).unknown.contrast).toBe(1)
})

test('measures inside frames and shadow DOM, and counts what it could not measure', async () => {
  const m = await (await open('/design-deep')).measure()
  const at = (text: string) => m.nodes.find((n) => n.text === text)
  expect(at('틀 글')).toMatchObject({ selector: '#same >> p.in', color: 'rgb(170, 170, 170)' })
  // The position is shifted by the frame's border and padding.
  expect(at('틀 글')!.rect.x).toBe(20 + 5 + 20)
  expect(at('그늘 글')).toMatchObject({ selector: 'x-card >> p.in', grounds: ['rgb(255, 255, 255)'] })
  expect(at('그림 위의 글')!.grounds).toBe('unknown')
  expect(at('다른 색 표기')!.color).toMatch(/^color\(srgb 0\.74\d+ 0\.74\d+ 0\.74\d+\)$/)
  expect(at('표시한 글')!.ignore).toEqual(['contrast'])
  expect(m.skipped).toMatchObject({ frames: 1, canvas: 1 })
  // On reaching a frame of another site, it stops tabbing and notes that it did not see everything.
  expect(m.skipped.focus).toBe(true)
  expect(m.focus.map((f) => f.selector)).toContain('#same >> button')
  expect(JSON.stringify(m)).not.toContain('hunter')
})

test('does not change the text of an editor, and restores focus and scrolling', async () => {
  const s = await open('/design-editor')
  const still = `matchMedia('(prefers-reduced-motion: reduce)').matches`
  const before = await s.read(still)
  const m = await s.measure()
  expect(m.focus.map((f) => f.text)).toEqual(['처음', '', '끝', '먼 곳'])
  expect(m.focus.every((f) => f.changed)).toBe(true)
  expect(m.skipped.focus).toBe(false)
  expect(await s.read(`[t.value, scrollY, document.activeElement.localName].join()`)).toBe('글,0,body')
  expect(await s.read(still)).toBe(before)
})

test('with many things to press, looks at only the first 40, and at the same ones when repeated', async () => {
  const s = await open('/design-stops')
  const m = await s.measure()
  expect(m.focus.map((f) => f.text)).toEqual(Array.from({ length: 40 }, (_, i) => `단추 ${i}`))
  expect(m.skipped.focus).toBe(true)
  expect(await s.measure()).toEqual(m)
})

test('a button that disappears on blur cannot be compared, so it notes that it did not see everything', async () => {
  const m = await (await open('/design-brief')).measure()
  expect(m.focus.map((f) => [f.text, f.changed])).toEqual([
    ['줄', true],
    ['끝', true],
  ])
  expect(m.skipped.focus).toBe(true)
})

test('stops when Tab changes the address and notes that it did not see everything', async () => {
  for (const path of ['/design-leave', '/design-hash']) {
    const m = await (await open(path)).measure()
    expect(m.skipped.focus).toBe(true)
    expect(m.url).toBe(site.url + path)
    expect(m.nodes.some((n) => n.text === '하나')).toBe(true)
  }
})

test('measures up to 5,000 elements and counts the rest', async () => {
  const m = await (await open('/design-many')).measure(SIZE, false)
  expect(m.nodes).toHaveLength(5000)
  expect(m.skipped.nodes).toBeGreaterThanOrEqual(100)
  expect(m.focus).toEqual([])
})

test('does not measure when the size differs', async () => {
  await expect((await open('/design-inner')).measure({ width: 390, height: 844 })).rejects.toThrow(
    /did not become 390×844/,
  )
})
