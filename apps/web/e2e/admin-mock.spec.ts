import { expect, test, type Page } from '@playwright/test'

// 폰과 태블릿의 원격 관리(원격 동등화 설계 7절). 가짜 API의 PIN은 123456이다.
test.use({ hasTouch: true })

const open = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await page.goto('/?mock=1&device=1&lang=en')
}
const unlock = async (page: Page) => {
  await page.getByRole('button', { name: 'Unlock to manage' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Remote admin lock' })
  await sheet.getByLabel('PIN').fill('123456')
  await sheet.getByRole('button', { name: 'Unlock' }).tap()
  await expect(sheet).toHaveCount(0)
}
const checkAppControl = async (page: Page) => {
  const controls = page.getByRole('checkbox', { name: 'Allow app control' })
  await expect(controls).toHaveCount(0)
  await unlock(page)
  await expect(controls.first()).toBeChecked()
  await expect(controls.nth(1)).not.toBeChecked()
  await controls.nth(1).tap()
  await expect(page.getByLabel('Pairing code', { exact: true }).first()).toBeVisible()
  await controls.nth(1).tap()
  await expect(page.getByLabel('Pairing code', { exact: true })).toHaveCount(0)
}
/** 가로로 넘치지 않고, 보이는 단추가 모두 손가락 크기다. */
const fits = async (page: Page, root: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  const bad = await page.locator(root).evaluate((el) => {
    const wide = [...el.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
    const small = [...el.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 44)
    return [...wide, ...small].map((e) => e.outerHTML.slice(0, 120))
  })
  expect(bad).toEqual([])
}

test('390: 잠금을 풀고 데몬을 업데이트하고 기기를 추가한다', async ({ page }) => {
  await open(page, 390, 844)
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  await page.getByRole('button', { name: 'Manage devices' }).tap()
  await checkAppControl(page)
  await fits(page, '[data-admin]')
  await page.getByRole('button', { name: 'Update daemon' }).tap()
  await page.getByRole('button', { name: '+ Connect remote computer' }).tap()
  const add = page.getByRole('dialog', { name: 'Add device' })
  await add.getByLabel('Name').fill('mini')
  await add.getByLabel('Pairing code').fill('orca://pair?x')
  await fits(page, '[role=dialog]')
  await add.getByRole('button', { name: 'Add device' }).tap()
  await expect(add).toHaveCount(0)
})

test('390: 잠금을 풀고 새 폰을 등록할 QR을 띄운다', async ({ page }) => {
  await open(page, 390, 844)
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  await page.getByRole('button', { name: 'Phone access' }).tap()
  await unlock(page)
  await page.getByRole('button', { name: 'Add phone' }).tap()
  await expect(page.getByRole('img', { name: 'QR code' })).toBeVisible()
  await fits(page, '[data-admin]')
})

test('390: 화면 자판이 올라와도 PIN 칸과 단추가 보인다', async ({ page }) => {
  await open(page, 390, 844)
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  await page.getByRole('button', { name: 'Phone access' }).tap()
  await page.getByRole('button', { name: 'Unlock to manage' }).tap()
  const sheet = page.getByRole('dialog', { name: 'Remote admin lock' })
  // iPhone 숫자 자판은 약 340px이다.
  const box = (await sheet.boundingBox())!
  expect(box.y + box.height).toBeLessThan(844 - 340)
})

test('820: 태블릿 설정에서 잠금을 풀고 관리한다', async ({ page }) => {
  await open(page, 820, 1180)
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  // 손가락 크기로 키우면서 동그란 강조색 단추가 찌그러지지 않는다.
  const swatch = (await page
    .getByRole('button', { name: /^Accent/ })
    .first()
    .boundingBox())!
  expect(swatch.width).toBe(swatch.height)
  await page.getByRole('button', { name: 'Daemons · remote' }).tap()
  await checkAppControl(page)
  await fits(page, '[role=dialog]')
  await page.getByRole('button', { name: 'Show pairing QR' }).tap()
  await page.getByRole('button', { name: 'Add phone' }).tap()
  await expect(page.getByRole('img', { name: 'QR code' })).toBeVisible()
  await fits(page, '[role=dialog]')
})

for (const [width, height] of [
  [390, 844],
  [820, 1180],
] as const) {
  test(`${width}: 관리 인증 만료 후 앱 조작 변경을 취소하고 다시 인증한다`, async ({ page }) => {
    await open(page, width, height)
    await page.getByRole('button', { name: 'Settings', exact: true }).tap()
    await page.getByRole('button', { name: width === 390 ? 'Manage devices' : 'Daemons · remote' }).tap()
    const control = page.getByRole('checkbox', { name: 'Allow app control' }).first()
    await expect(control).toHaveCount(0)
    await unlock(page)
    await expect(control).toBeChecked()
    await page.clock.setFixedTime(Date.now() + 601_000)
    await control.tap()
    const sheet = page.getByRole('dialog', { name: 'Remote admin lock' })
    await sheet.getByRole('button', { name: 'Cancel' }).tap()
    await expect(control).toBeChecked()
    await control.tap()
    await sheet.getByLabel('PIN').fill('123456')
    await sheet.getByRole('button', { name: 'Unlock' }).tap()
    await expect(sheet).toHaveCount(0)
    await expect(control).not.toBeChecked()
    await control.tap()
    await expect(control).toBeChecked()
  })
}
