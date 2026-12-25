import { expect, test, type Page } from '@playwright/test'
import type { DeviceInput } from '@pitter/protocol'

/** 가짜 API가 기록한 기기 입력. */
const inputs = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pitterDeviceInputs?: DeviceInput[] }).__pitterDeviceInputs ?? [])

// 가짜 API로 기기 탭(설계 §5.4·§9 가짜 API e2e): 고르기 → 탭 → 가짜 JPEG 그리기 → 화면 비율 맞춤 → 클릭.
test('pick a simulator, draw fake frames and fit the device in the pane', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /New simulator/ }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a device' })
  await expect(picker.getByRole('group', { name: 'iOS' })).toContainText('Booted')
  await picker.getByRole('button', { name: /iPhone 17 Pro/ }).click()
  await expect(picker).toBeHidden()
  await expect(page.getByRole('tab', { name: /iPhone 17 Pro/ })).toHaveAttribute('aria-selected', 'true')
  const pane = page.locator('[data-device-pane]')
  await expect(pane.locator('[data-device-state="live"]')).toBeVisible()
  const canvas = pane.locator('canvas')
  // 가짜 프레임(390×844)을 그리면 캔버스 그림 크기가 그 크기가 된다.
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`)).toBe('390x844')
  // 화면 비율 그대로 칸 안에 맞춘다(contain).
  const c = (await canvas.boundingBox())!
  const center = (await page.locator('[data-region="center"]').boundingBox())!
  expect(Math.abs(c.width / c.height - 390 / 844)).toBeLessThan(0.01)
  expect(c.height).toBeLessThanOrEqual(center.height)
  expect(c.y + c.height).toBeLessThanOrEqual(center.y + center.height)
  // 누르는 동안 가짜 기기가 누른 자리에 점을 그린다.
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2)
  await page.mouse.down()
  await expect
    .poll(() =>
      canvas.evaluate((el: HTMLCanvasElement) => {
        const d = el.getContext('2d')!.getImageData(195, 422, 1, 1).data
        return d[0]! > 180 && d[1]! > 140
      }),
    )
    .toBe(true)
  await page.mouse.up()
  // 클릭은 화면 가운데 좌표(0..1)의 touch begin·end로 가짜 API에 도착한다.
  const touches = await inputs(page)
  const begin = touches.find((m) => m.type === 'touch' && m.phase === 'begin')
  expect(begin).toMatchObject({ type: 'touch', phase: 'begin' })
  expect(Math.abs((begin as { x: number }).x - 0.5)).toBeLessThan(0.02)
  expect(Math.abs((begin as { y: number }).y - 0.5)).toBeLessThan(0.02)
  await expect.poll(async () => (await inputs(page)).some((m) => m.type === 'touch' && m.phase === 'end')).toBe(true)
  await pane.getByRole('button', { name: 'Home' }).click()
  await expect.poll(async () => (await inputs(page)).some((m) => m.type === 'button' && m.name === 'home')).toBe(true)
  await page.screenshot({ path: 'test-results/device-mock.png' })
})

// 느린 화면 흉내(CPU 10배 느리게): 그림이 계속 바뀌고(멈추지 않음) 입력도 곧 도착한다.
test('a slow screen keeps drawing new frames and sending input', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /New simulator/ }).click()
  await page
    .getByRole('dialog', { name: 'Choose a device' })
    .getByRole('button', { name: /iPhone 17 Pro/ })
    .click()
  const pane = page.locator('[data-device-pane]')
  await expect(pane.locator('[data-device-state="live"]')).toBeVisible()
  const canvas = pane.locator('canvas')
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width)).toBe(390)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 10 })
  try {
    // 가짜 기기는 그림마다 "frame N"을 쓴다. 그 줄의 픽셀 합이 3초 동안 여러 번 바뀌어야 한다.
    const seen = new Set<number>()
    const end = Date.now() + 3000
    while (Date.now() < end) {
      seen.add(
        await canvas.evaluate((el: HTMLCanvasElement) =>
          el
            .getContext('2d')!
            .getImageData(32, 140, 160, 28)
            .data.reduce((n, v) => n + v, 0),
        ),
      )
      await page.waitForTimeout(150)
    }
    expect(seen.size).toBeGreaterThanOrEqual(3)
    await pane.getByRole('button', { name: 'Home' }).click()
    await expect
      .poll(async () => (await inputs(page)).some((m) => m.type === 'button' && m.name === 'home'), { timeout: 5000 })
      .toBe(true)
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  }
})

// 폰(390×844): + 시트에서 시뮬레이터를 고르고, 화면이 폭을 채우며 도구 줄이 화면 아래에 접혀 있다.
test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('pick a simulator from the sheet, fill the width and touch', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await page.getByRole('button', { name: 'Spaces' }).click()
    await page.getByRole('button', { name: /zsh · st/ }).click()
    await page.getByRole('button', { name: 'New tab' }).click()
    await page.getByRole('menuitem', { name: /New simulator/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Choose a device' })
    await sheet.getByRole('menuitem', { name: /iPhone 17 Pro/ }).click()
    const pane = page.locator('[data-device-pane]')
    await expect(pane.locator('[data-device-state="live"]')).toBeVisible()
    const canvas = pane.locator('canvas')
    await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height}`)).toBe('390x844')
    const c = (await canvas.boundingBox())!
    const toolbar = (await pane.getByRole('toolbar').boundingBox())!
    // 화면은 비율을 지키며 폭 안에 들어가고(390×844 화면은 높이가 먼저 찬다), 도구 줄은 화면 아래에 있다.
    expect(c.width).toBeLessThanOrEqual(390)
    expect(toolbar.y - (c.y + c.height)).toBeLessThan(24)
    expect(Math.abs(c.width / c.height - 390 / 844)).toBeLessThan(0.01)
    expect(toolbar.y).toBeGreaterThanOrEqual(c.y + c.height)
    await expect(pane.getByRole('button', { name: 'Rotate' })).toBeHidden()
    await pane.getByRole('button', { name: 'More' }).click()
    await expect(pane.getByRole('button', { name: 'Rotate' })).toBeVisible()
    await page.screenshot({ path: 'test-results/device-mock-phone.png' })
  })
})

test('채널 보기에서도 기기 화면이 칸 안에 놓인다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '새 탭', exact: true }).click()
  await page.getByRole('menuitem', { name: /시뮬레이터/ }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /iPhone 17 Pro/ })
    .click()
  const canvas = page.locator('[data-device-pane] canvas')
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width)).toBe(390)
  await page.getByRole('button', { name: '채널 보기', exact: true }).click()
  await expect(page.locator('.ch-mode')).toBeVisible()
  await page.locator('.ch-row').filter({ hasText: 'docs/release' }).first().click()
  await page.getByRole('tab', { name: /iPhone 17 Pro/ }).click()
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width)).toBe(390)
  for (const light of [false, true]) {
    await page.evaluate((on) => document.documentElement.classList.toggle('light', on), light)
    const c = (await canvas.boundingBox())!
    const center = (await page.locator('[data-region="center"]').boundingBox())!
    expect(c.x).toBeGreaterThanOrEqual(center.x)
    expect(c.y + c.height).toBeLessThanOrEqual(center.y + center.height)
    if (process.env.PITTER_SHOTS)
      await page.screenshot({ path: `${process.env.PITTER_SHOTS}/channels-device-${light ? 'light' : 'dark'}.png` })
  }
})

test('시뮬레이터 설정으로 기본 기기와 마지막 기기, 매번 선택 및 단축키를 전환한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  const d = page.getByRole('dialog', { name: '설정', exact: true })
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await d.locator('nav').getByRole('button', { name: '모바일 에뮬레이터', exact: true }).click()
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await expect(d).toBeHidden()
  }
  const menu = () => page.getByRole('button', { name: '새 탭', exact: true }).click()
  const start = page.getByRole('menuitem', { name: /새 시뮬레이터/ })
  const picker = page.getByRole('dialog', { name: '기기 고르기' })
  const mode = d.getByLabel('새 탭을 열 때', { exact: true })
  const fixed = d.getByLabel('기본 기기', { exact: true })
  const enable = d.getByLabel(/모바일 에뮬레이터 사용/)
  await open()
  await mode.selectOption('specific')
  await fixed.selectOption('ios:MOCK-IPAD')
  await d.getByLabel('대상 기기').selectOption('mini')
  await expect(mode).toHaveValue('last-used')
  await d.getByLabel('대상 기기').selectOption('mac')
  await expect(fixed).toHaveValue('ios:MOCK-IPAD')
  await d.screenshot({ path: 'test-results/settings-ko-emulatorDevice.png' })
  await d.locator('nav').getByRole('button', { name: '키보드 단축키', exact: true }).click()
  await d.getByRole('button', { name: '시뮬레이터 선택', exact: true }).click()
  await page.keyboard.press('Control+Shift+U')
  await close()
  await page.keyboard.press('Control+Shift+U')
  const ipad = page.getByRole('tab', { name: /iPad Air/ })
  await expect(ipad).toHaveAttribute('aria-selected', 'true')
  await expect(picker).toBeHidden()
  await menu()
  await page.getByRole('menuitem', { name: /다른 시뮬레이터 선택/ }).click()
  await picker.getByRole('button', { name: /iPhone 17/ }).click()
  const phone = page.getByRole('tab', { name: /iPhone 17/ })
  await expect(phone).toHaveAttribute('aria-selected', 'true')
  await open()
  await mode.selectOption('last-used')
  await close()
  await ipad.click()
  await menu()
  await start.click()
  await expect(phone).toHaveAttribute('aria-selected', 'true')
  await expect(phone).toHaveCount(1)
  await open()
  await mode.selectOption('ask')
  await close()
  await menu()
  await start.click()
  await expect(picker).toBeVisible()
  await page.keyboard.press('Escape')
  await open()
  await d.getByRole('button', { name: '기록 지우기' }).click()
  await expect(d.getByText('아직 선택한 기기가 없습니다.')).toBeVisible()
  await enable.uncheck()
  await expect(mode).toBeDisabled()
  await close()
  await menu()
  await expect(start).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Shift+U')
  await expect(picker).toBeHidden()
  await expect(phone).toHaveAttribute('aria-selected', 'true')
})

test('시뮬레이터 설정에서 테스트 프롬프트를 복사한다', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value: string) => sessionStorage.setItem('copied-prompt', value) },
    }),
  )
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정', exact: true })
  const search = d.getByRole('searchbox')
  await search.fill('Example prompts')
  await search.press('Enter')
  const buttons = d.getByRole('button', { name: '프롬프트 복사' })
  await expect(buttons).toHaveCount(3)
  await buttons.nth(1).click()
  await expect(d.getByText('복사했습니다.', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('copied-prompt'))).toContain('장바구니')
  await d.screenshot({ path: 'test-results/settings-ko-emulatorExamples.png' })
})
