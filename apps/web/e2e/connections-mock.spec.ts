import { expect, test, type Page } from '@playwright/test'

// 가짜 API로 연결 화면을 확인한다(목록, 열기, 호스트 키, 운영 표시, 넘침).
const open = async (page: Page, lang = 'ko') => {
  await page.goto(`/?mock=1&lang=${lang}`)
  await page.getByRole('button', { name: lang === 'ko' ? '연결' : 'Connections', exact: true }).click()
  await expect(page.locator('[data-connection="c-dev"]')).toBeVisible()
}
const fits = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((all) =>
    all.every((el) => {
      const { left, right } = el.getBoundingClientRect()
      return left >= 0 && right <= innerWidth && el.scrollWidth <= el.clientWidth + 1
    }),
  )

test('운영 서버는 지문과 암호를 확인하고 열며, 탭에 드러난다', async ({ page }, info) => {
  await open(page)
  await page.locator('[data-connection="c-prod"] .cn-open').click()
  const key = page.getByRole('dialog', { name: '처음 연결하는 서버예요' })
  await expect(key.getByRole('button', { name: '취소' })).toBeFocused()
  await key.getByRole('button', { name: '확인했어요, 연결' }).click()
  await page.getByLabel('개인 키의 암호').fill('pass')
  await page.keyboard.press('Enter')
  const tab = page.locator('.tab-strip [data-production]')
  await expect(tab).toContainText('운영')
  await expect(page.locator('[data-terminal^="ssh:"]')).toBeVisible()
  await expect(page.locator('.notice, [data-notice]')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('tab.png') })
})

test('바뀐 키에서 Enter를 누르면 연결하지 않는다', async ({ page }) => {
  await open(page)
  await page.locator('[data-connection="c-moved"] .cn-open').click()
  await expect(page.getByRole('dialog', { name: '서버의 키가 바뀌었어요' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-terminal^="ssh:"]')).toHaveCount(0)
})

test('새 연결을 만들고, 메뉴에서 고치고 지운다', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '새 연결' }).click()
  const form = page.getByRole('dialog', { name: '새 연결' })
  const save = form.getByRole('button', { name: '저장', exact: true })
  await expect(save).toBeDisabled()
  await form.getByLabel('이름', { exact: true }).fill('시험')
  await form.getByLabel('주소').fill('test.example.com')
  await form.getByLabel('사용자').fill('me')
  await save.click()
  const row = page.locator('[data-connection]', { hasText: '시험' })
  await expect(row).toContainText('me@test.example.com')
  await row.locator('.cn-open').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '연결 지우기' }).click()
  await page.getByRole('dialog', { name: '연결 지우기' }).getByRole('button', { name: '연결 지우기' }).click()
  await expect(row).toHaveCount(0)
})

for (const width of [820, 1440])
  for (const light of [false, true])
    test(`폭 ${width}에서 넘치지 않는다(${light ? '밝은' : '어두운'} 화면)`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 800 })
      await open(page, light ? 'en' : 'ko')
      await page.evaluate((on) => document.documentElement.classList.toggle('light', on), light)
      expect(await fits(page, '.cn-list')).toBe(true)
      await page.screenshot({ path: info.outputPath('list.png') })
      await page.locator('[data-connection="c-prod"] .cn-icon').click({ force: true })
      await page.getByRole('menuitem', { name: light ? 'Edit connection' : '연결 고치기' }).click()
      await expect(page.getByRole('dialog').last()).toBeVisible()
      expect(await fits(page, '.cn-form')).toBe(true)
      await page.screenshot({ path: info.outputPath('form.png') })
      await page.keyboard.press('Escape')
      // 좁은 창에서는 왼쪽이 서랍이다. 고치기 창만 닫혀야 한다.
      await page.locator('[data-connection="c-moved"] .cn-open').click()
      await expect(page.locator('.cn-key')).toHaveCount(2)
      expect(await fits(page, '.cn-key')).toBe(true)
      await page.screenshot({ path: info.outputPath('key.png') })
    })
