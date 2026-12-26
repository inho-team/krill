import { expect, test, type Page } from '@playwright/test'
import type { ScreenInput } from '@pitter/protocol'

type Mock = { inputs: ScreenInput[]; drop(code: number): void }
const inputs = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pitterScreen: Mock }).__pitterScreen.inputs.slice())
const drop = (page: Page, code: number) =>
  page.evaluate((c) => (window as unknown as { __pitterScreen: Mock }).__pitterScreen.drop(c), code)
/** 캔버스의 한 줄을 읽는다. 그림이 움직이면 값이 바뀐다. */
const bottomLine = (page: Page) =>
  page.locator('[data-screen-pane] canvas').evaluate((c: HTMLCanvasElement) =>
    c
      .getContext('2d')!
      .getImageData(0, c.height - 12, c.width, 1)
      .data.reduce((n, v, i) => (n * 31 + v * (i + 1)) % 1_000_003, 0),
  )

// 가짜 API로 화면 탭(계획 S2 Task 6): 메뉴 → 탭 → 움직이는 그림 → 누르기·키 → 끊김 → 되살아남.
test('open another computer from the menu, see it move and control it', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: /^Screen · / })).toHaveCount(1)
  await page.getByRole('menuitem', { name: 'Screen · Mac mini' }).click()
  await expect(page.getByRole('tab', { name: 'Mac mini' })).toHaveAttribute('aria-selected', 'true')
  const pane = page.locator('[data-screen-pane]')
  await expect(pane).toHaveAttribute('data-screen-state', 'live')
  const canvas = pane.locator('canvas')
  expect(await canvas.evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`)).toBe('1920x1080')
  const first = await bottomLine(page)
  await expect.poll(() => bottomLine(page)).not.toBe(first)

  // 화면 비율 그대로 칸 안에 맞춘다.
  const c = (await canvas.boundingBox())!
  const center = (await page.locator('[data-region="center"]').boundingBox())!
  expect(Math.abs(c.width / c.height - 16 / 9)).toBeLessThan(0.01)
  expect(c.y + c.height).toBeLessThanOrEqual(center.y + center.height)

  await page.mouse.click(c.x + c.width / 4, c.y + c.height / 2)
  await expect(pane.getByText('Typing goes to this computer')).toBeVisible()
  const presses = (await inputs(page)).filter((i) => i.type === 'pointer' && i.buttons === 1)
  expect(presses).toHaveLength(1)
  expect(presses[0]).toMatchObject({ x: expect.closeTo(0.25, 2), y: expect.closeTo(0.5, 2), clicks: 1 })
  await expect(canvas).toHaveCSS('cursor', 'none')

  // ⌃`는 새 터미널을 열지 않고 원격으로 간다.
  const tabs = await page.getByRole('tab').count()
  await page.keyboard.press('Control+Backquote')
  await pane.getByRole('button', { name: 'Spotlight' }).click()
  await page.keyboard.press('a')
  const keys = (await inputs(page)).flatMap((i) => (i.type === 'key' && i.down ? [i.code] : []))
  expect(keys).toEqual(['ControlLeft', 'Backquote', 'MetaLeft', 'Space', 'KeyA'])
  expect(await page.getByRole('tab').count()).toBe(tabs)

  // 칸 밖을 누르면 풀린다.
  await page.getByRole('heading', { name: 'Shared worktrees' }).click()
  await expect(page.getByRole('tab', { name: 'Mac mini' })).toHaveAttribute('aria-selected', 'true')
  await expect(pane.getByText('Typing goes to this computer')).toBeHidden()
  expect((await inputs(page)).at(-1)).toEqual({ type: 'release' })
  await page.screenshot({ path: 'test-results/screen-mock.png' })

  await drop(page, 1012)
  await expect(pane).toHaveAttribute('data-screen-state', 'reconnecting')
  await expect(pane.getByText('Reconnecting…')).toBeVisible()
  await expect(pane).toHaveAttribute('data-screen-state', 'live')

  // 기기는 켜져 있다고 하므로 한 번 다시 붙는다. 그림이 나오기 전에 또 거절당하면 멈추고 이유를 보인다.
  await page.evaluate(async () => {
    const mock = () => (window as unknown as { __pitterScreen: Mock }).__pitterScreen
    const before = mock().drop
    before(4403)
    while (mock().drop === before) await new Promise((r) => setTimeout(r, 5))
    mock().drop(4403)
  })
  await expect(pane.getByText(/screen is turned off/)).toBeVisible()
  await page.screenshot({ path: 'test-results/screen-mock-off.png' })
  await pane.getByRole('button', { name: 'Reopen' }).click()
  await expect(pane).toHaveAttribute('data-screen-state', 'live')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('open the screen from the sheet, fill the width and press', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await page.getByRole('button', { name: 'Spaces' }).click()
    await page.getByRole('button', { name: /zsh · st/ }).click()
    await page.getByRole('button', { name: 'New tab' }).click()
    await page.getByRole('menuitem', { name: 'Screen · Mac mini' }).click()
    const pane = page.locator('[data-screen-pane]')
    await expect(pane).toHaveAttribute('data-screen-state', 'live')
    const c = (await pane.locator('canvas').boundingBox())!
    expect(c.width).toBe(390)
    expect(Math.abs(c.width / c.height - 16 / 9)).toBeLessThan(0.01)
    await expect(pane.getByRole('button')).toHaveCount(0)
    await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2)
    await expect
      .poll(async () => (await inputs(page)).flatMap((i) => (i.type === 'pointer' ? [i.buttons] : [])))
      .toEqual([1, 0])
    await page.screenshot({ path: 'test-results/screen-mock-phone.png' })
  })
})
