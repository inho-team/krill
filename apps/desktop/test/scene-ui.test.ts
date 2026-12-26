import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'

// Checks that a scene uploaded by command appears in a 3D tab, changes to a fixed version, and cannot leave the app.
const out = (p: string) => fileURLToPath(new URL(`../out/${p}`, import.meta.url))
let app: ElectronApplication
let win: Page
let userData: string
let folder: string

// Each test makes a new app and folder, so a retried test starts from the same state.
beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), 'pitter-scene-ui-'))
  folder = join(userData, 'box')
  mkdirSync(join(folder, 'lib'), { recursive: true })
  writeFileSync(
    join(folder, 'lib', 'box.js'),
    `import * as THREE from 'three'
export const box = (color) => new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4).translate(0, 2, 0), new THREE.MeshStandardMaterial({ color }))`,
  )
  app = await electron.launch({
    args: [out('main.mjs'), '--lang=en'],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
}, 60_000)
afterEach(async () => {
  await app?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

/** A pitter command that connects only to the app launched by this test. */
const pitter = (...argv: string[]) =>
  new Promise<{ code: number; text: string }>((done) => {
    const { PITTER_CONNECTION: _, KRILL_CONNECTION: __, ...env } = process.env
    execFile(
      process.execPath,
      [out('cli/pitter.mjs'), ...argv],
      { env: { ...env, PITTER_USER_DATA: userData } },
      (e, stdout, stderr) => done({ code: e ? Number(e.code) : 0, text: stdout + stderr }),
    )
  })
const save = async (title: string, main: string, more: object = {}) => {
  writeFileSync(join(folder, 'scene.json'), JSON.stringify({ kit: 1, name: 'box', title, ...more }))
  writeFileSync(join(folder, 'main.js'), main)
  const r = await pitter('scene', 'save', folder)
  expect(r).toMatchObject({ code: 0 })
}
const BOX = (color: string, more = '') => `import { box } from 'scene/lib/box.js'
export default ({ scene, rider }) => { scene.add(box('${color}')); ${more} }`
const sceneTab = () => win.locator('[data-tab="scene-box"] [role=tab]')
/** At first it is a chat, so there is no tab bar. A tab opened in the background is shown by a button in the title bar. */
const showTabs = () => win.getByRole('button', { name: 'Open tabs 1' }).click()
/** Uploads one scene, opens its tab, and waits until it appears on screen. */
const openBox = async () => {
  await save('Blue box', BOX('blue'))
  await showTabs()
  await sceneTab().click()
  await front().waitFor({ timeout: 30_000 })
}
type Seat = { x: number; z: number; drone: boolean }
/** Distance from the starting position (x 0, z 12). */
const fromStart = (at: Seat | undefined) => (at ? Math.hypot(at.x, at.z - 12) : 0)
/** Returns a function that reads the position the scene last reported to Pitter. A new version starts from it. */
const reportedSeat = async () => {
  await win.evaluate(() => {
    addEventListener('message', (e) => {
      const m = (e.data as { pitterScene?: { kind: string; view?: Seat } } | null)?.pitterScene
      if (m?.kind === 'stats') Object.assign(globalThis, { seat: m.view })
    })
  })
  return () => win.evaluate(() => (globalThis as { seat?: Seat }).seat)
}
const front = () => win.locator('iframe.scene-frame[data-front=true]')
const inside = () => front().contentFrame()
const shot = async (name: string) => {
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, `${name}.png`) })
}

test('an uploaded scene opens in a background tab, and updates keep the position', { timeout: 90_000 }, async () => {
  await save('Red box', BOX('red'))
  await showTabs()
  const tab = sceneTab()
  await tab.waitFor()
  expect(await tab.getAttribute('aria-selected')).toBe('false')
  expect(await tab.getByRole('img', { name: 'New scene' }).count()).toBe(1)
  await tab.click()
  await front().waitFor({ timeout: 30_000 })
  await expect.poll(() => win.locator('.scene-fps').innerText(), { timeout: 20_000 }).toMatch(/^\d+fps$/)
  // A scene without a path starts with the drone. Switch to the bicycle and move.
  // On a slow screen it moves less in the same time, so stop by the position the scene reported to Pitter, not by time.
  const seat = await reportedSeat()
  await inside().locator('canvas').first().focus()
  await win.keyboard.press('f')
  await win.keyboard.down('w')
  await expect.poll(async () => fromStart(await seat()), { timeout: 30_000 }).toBeGreaterThan(3)
  await win.keyboard.up('w')
  const moved = await seat()
  await shot('scene-1')

  await save('Blue box', BOX('blue', 'globalThis.at = () => ({ x: rider.x, z: rider.z, drone: rider.drone })'))
  await expect.poll(() => tab.innerText(), { timeout: 10_000 }).toBe('Blue box')
  await expect.poll(() => win.locator('.scene-bar select').inputValue()).toBe('2')
  await expect
    .poll(
      async () => (await win.locator('iframe.scene-frame').count()) === 1 && (await front().getAttribute('title')),
      {
        timeout: 30_000,
      },
    )
    .toBe('Blue box')
  const at = await inside()
    .locator('html')
    .evaluate(() => (globalThis as unknown as { at(): Seat }).at())
  // The moved position, not the starting one. It coasts forward after the key is released, so it may be further along.
  expect(fromStart(at)).toBeGreaterThanOrEqual(fromStart(moved))
  expect(at.drone).toBe(false)
  await shot('scene-2')
})

test('pressing Esc returns focus to Pitter', { timeout: 60_000 }, async () => {
  await openBox()
  await inside().locator('canvas').first().focus()
  expect(await win.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME')
  await win.keyboard.press('Escape')
  await expect.poll(() => win.evaluate(() => document.activeElement?.className)).toBe('scene-pane')
})

test('a version that fails to run keeps the current one, and the command says why', { timeout: 60_000 }, async () => {
  await openBox()
  await save('Broken', 'export default () => { nope.x = 1 }')
  await win.getByRole('alert').getByText('nope is not defined').waitFor({ timeout: 20_000 })
  expect(await front().getAttribute('title')).toBe('Blue box')
  const png = join(userData, 'shot.png')
  const bad = await pitter('scene', 'shot', 'box', '--out', png)
  expect(bad.code).toBe(1)
  expect(bad.text).toContain('! nope is not defined')
  const good = await pitter('scene', 'shot', 'box', '--version', '1', '--view', '0,14,0', '--out', png)
  expect(good.text).toMatch(/Frames per second: \d+/)
  expect(good.code).toBe(0)
  expect(readFileSync(png).subarray(1, 4).toString()).toBe('PNG')
  // Do not leave behind the space opened for capturing.
  expect(await app.evaluate(() => globalThis.pitterBrowser.snapshot().spaces)).toEqual([])
})

test('a scene that never ends does not freeze the Pitter window', { timeout: 60_000 }, async () => {
  await openBox()
  await save('Stuck', 'export default () => { for (;;); }')
  await expect.poll(() => win.locator('iframe.scene-frame').count(), { timeout: 10_000 }).toBe(2)
  await win.waitForTimeout(1500)
  const start = Date.now()
  expect(await win.evaluate(() => 1 + 1)).toBe(2)
  expect(Date.now() - start).toBeLessThan(1000)
  await win.getByRole('alert').getByText('The scene is not responding.').waitFor({ timeout: 20_000 })
  expect(await win.locator('iframe.scene-frame').count()).toBe(1)
  expect(await front().getAttribute('title')).toBe('Blue box')
})
