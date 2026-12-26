import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { execFile } from 'node:child_process'
import electronPath from 'electron'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'

// 명령으로 올린 장면이 3D 탭에 뜨고, 고친 판으로 바뀌고, 앱 밖으로 나가지 못하는지 본다.
const out = (p: string) => fileURLToPath(new URL(`../out/${p}`, import.meta.url))
let app: ElectronApplication
let win: Page
let userData: string
let folder: string

// 다시 돌리는 시험도 처음과 같은 상태에서 시작하도록 시험마다 앱과 폴더를 새로 만든다.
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

/** 이 시험이 띄운 앱에만 붙는 pitter 명령. */
const pitter = (...argv: string[]) =>
  new Promise<{ code: number; text: string }>((done) => {
    const { PITTER_CONNECTION: _, KRILL_CONNECTION: __, ...env } = process.env
    execFile(
      electronPath as unknown as string,
      [out('cli/pitter.mjs'), ...argv],
      { env: { ...env, ELECTRON_RUN_AS_NODE: '1', PITTER_USER_DATA: userData } },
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
/** 처음에는 대화방이라 탭 줄이 없다. 뒤에서 열린 탭은 제목 줄의 단추로 알린다. */
const showTabs = () => win.getByRole('button', { name: 'Open tabs 1' }).click()
/** 장면 하나를 올리고 탭을 열어 화면에 나올 때까지 기다린다. */
const openBox = async () => {
  await save('Blue box', BOX('blue'))
  await showTabs()
  await sceneTab().click()
  await front().waitFor({ timeout: 30_000 })
}
type Seat = { x: number; z: number; drone: boolean }
/** 처음 자리(x 0, z 12)에서 떨어진 거리. */
const fromStart = (at: Seat | undefined) => (at ? Math.hypot(at.x, at.z - 12) : 0)
/** 장면이 Pitter에 마지막으로 알린 자리를 읽는 함수를 준다. 새 판은 이 자리에서 시작한다. */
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

test('올린 장면이 뒤에 탭으로 열리고, 고쳐 올리면 보던 자리에서 바뀐다', { timeout: 90_000 }, async () => {
  await save('Red box', BOX('red'))
  await showTabs()
  const tab = sceneTab()
  await tab.waitFor()
  expect(await tab.getAttribute('aria-selected')).toBe('false')
  expect(await tab.getByRole('img', { name: 'New scene' }).count()).toBe(1)
  await tab.click()
  await front().waitFor({ timeout: 30_000 })
  await expect.poll(() => win.locator('.scene-fps').innerText(), { timeout: 20_000 }).toMatch(/^\d+fps$/)
  // 길이 없는 장면은 드론으로 시작한다. 자전거로 바꿔 자리를 옮긴다.
  // 화면이 느리면 같은 시간에 덜 움직이므로, 시간이 아니라 장면이 Pitter에 알린 자리를 보고 멈춘다.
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
  // 처음 자리가 아니라 옮겨 간 자리다. 키를 뗀 뒤에도 앞으로 미끄러지므로 더 나아가 있을 수 있다.
  expect(fromStart(at)).toBeGreaterThanOrEqual(fromStart(moved))
  expect(at.drone).toBe(false)
  await shot('scene-2')
})

test('Esc를 누르면 포커스가 Pitter로 돌아온다', { timeout: 60_000 }, async () => {
  await openBox()
  await inside().locator('canvas').first().focus()
  expect(await win.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME')
  await win.keyboard.press('Escape')
  await expect.poll(() => win.evaluate(() => document.activeElement?.className)).toBe('scene-pane')
})

test('실행되지 않는 새 판은 보던 판을 바꾸지 않고, 명령으로 이유를 알린다', { timeout: 60_000 }, async () => {
  await openBox()
  await save('Broken', 'export default () => { nope.x = 1 }')
  await win.getByRole('alert').getByText('nope is not defined').waitFor({ timeout: 20_000 })
  expect(await front().getAttribute('title')).toBe('Blue box')
  const png = join(userData, 'shot.png')
  const bad = await pitter('scene', 'shot', 'box', '--out', png)
  expect(bad.code).toBe(1)
  expect(bad.text).toContain('! nope is not defined')
  const good = await pitter('scene', 'shot', 'box', '--version', '1', '--view', '0,14,0', '--out', png)
  expect(good.text).toMatch(/초당 화면: \d+/)
  expect(good.code).toBe(0)
  expect(readFileSync(png).subarray(1, 4).toString()).toBe('PNG')
  // 찍느라 연 공간을 남기지 않는다.
  expect(await app.evaluate(() => globalThis.pitterBrowser.snapshot().spaces)).toEqual([])
})

test('끝나지 않는 장면이 Pitter 창을 멈추지 않는다', { timeout: 60_000 }, async () => {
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
