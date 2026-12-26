import { expect, test, type Page } from '@playwright/test'

// Checks the connections screen with the mock API (list, open, host key, production mark, overflow).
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

test('a production server opens after checking the fingerprint and passphrase, and stands out in the tab', async ({
  page,
}, info) => {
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

test('pressing Enter on a changed key does not connect', async ({ page }) => {
  await open(page)
  await page.locator('[data-connection="c-moved"] .cn-open').click()
  await expect(page.getByRole('dialog', { name: '서버의 키가 바뀌었어요' })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-terminal^="ssh:"]')).toHaveCount(0)
})

test('creates a connection, then edits and deletes it from the menu', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: '새 연결' }).click()
  const form = page.getByRole('dialog', { name: '새 연결' })
  const save = form.getByRole('button', { name: '저장', exact: true })
  await expect(save).toBeDisabled()
  await form.getByLabel('이름', { exact: true }).fill('Sample')
  await form.getByLabel('주소').fill('test.example.com')
  await form.getByLabel('사용자').fill('me')
  await save.click()
  const row = page.locator('[data-connection]', { hasText: 'Sample' })
  await expect(row).toContainText('me@test.example.com')
  await row.locator('.cn-open').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '연결 지우기' }).click()
  await page.getByRole('dialog', { name: '연결 지우기' }).getByRole('button', { name: '연결 지우기' }).click()
  await expect(row).toHaveCount(0)
})

for (const width of [820, 1440])
  for (const light of [false, true])
    test(`does not overflow at width ${width} (${light ? 'light' : 'dark'})`, async ({ page }, info) => {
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
      // In a narrow window the left side is a drawer. Only the edit window should close.
      await page.locator('[data-connection="c-moved"] .cn-open').click()
      await expect(page.locator('.cn-key')).toHaveCount(2)
      expect(await fits(page, '.cn-key')).toBe(true)
      await page.screenshot({ path: info.outputPath('key.png') })
    })
