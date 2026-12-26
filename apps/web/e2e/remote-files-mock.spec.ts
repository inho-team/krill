import { expect, test, type Page } from '@playwright/test'

// Checks the server files screen with the mock API (drag and drop, conflicts, text editing, deletion, overflow).
const open = async (page: Page, id = 'c-dev', lang = 'ko') => {
  await page.goto(`/?mock=1&lang=${lang}`)
  await page.getByRole('button', { name: lang === 'ko' ? '연결' : 'Connections', exact: true }).click()
  await page.locator(`[data-connection="${id}"] .cn-open`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: lang === 'ko' ? '파일 열기' : 'Open files' }).click()
}
const side = (page: Page, at: 'local' | 'remote') => page.locator(`[data-side="${at}"]`)
const row = (page: Page, at: 'local' | 'remote', name: string) => side(page, at).locator(`[data-name="${name}"]`)

test('uploads by drag and drop and asks about a conflicting name', async ({ page }, info) => {
  await open(page)
  await row(page, 'local', 'photo.jpg').dragTo(row(page, 'remote', 'app'))
  await expect(page.locator('[data-transfer][data-state="done"]')).toContainText('photo.jpg')
  await row(page, 'remote', 'app').dblclick()
  await expect(row(page, 'remote', 'photo.jpg')).toBeVisible()
  await side(page, 'remote').getByRole('button', { name: '윗폴더로' }).click()
  await row(page, 'local', 'notes.txt').dragTo(row(page, 'remote', 'backup.tar.gz'))
  const ask = page.getByRole('dialog', { name: '같은 이름이 1개 있어요' })
  await expect(ask.getByLabel('건너뛰기')).toBeFocused()
  await page.screenshot({ path: info.outputPath('conflict.png') })
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(page.locator('[data-transfer]')).toHaveCount(1)
})

test('opens and saves server text in the editor, and asks when closing without saving', async ({ page }, info) => {
  await open(page)
  await row(page, 'remote', 'notes.txt').dblclick()
  const editor = page.getByRole('textbox', { name: 'notes.txt 편집기' })
  await expect(editor).toContainText('Deployment order')
  await editor.click()
  await page.keyboard.type('checked ')
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('editor.png') })
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()
  await editor.click()
  await page.keyboard.type('more ')
  await page.locator('.tab-strip').getByText('notes.txt').click({ button: 'middle' })
  await expect(page.getByRole('dialog')).toContainText('/home/dev/notes.txt')
})

test('deleting a folder on a production server requires typing its name', async ({ page }, info) => {
  await open(page, 'c-prod')
  await page.getByRole('button', { name: '확인했어요, 연결' }).click()
  await page.getByLabel('개인 키의 암호').fill('pass')
  await page.keyboard.press('Enter')
  await expect(page.locator('.tab-strip [data-production]')).toContainText('운영')
  await row(page, 'remote', 'app').click()
  await page.keyboard.press('Delete')
  const ask = page.getByRole('dialog', { name: '지우기' })
  await expect(ask.getByRole('button', { name: '지우기' })).toBeDisabled()
  await page.screenshot({ path: info.outputPath('remove.png') })
  await ask.getByRole('textbox').fill('app')
  await page.keyboard.press('Enter')
  await expect(row(page, 'remote', 'app')).toHaveCount(0)
})

for (const width of [820, 1440])
  for (const light of [false, true])
    test(`does not overflow at width ${width} (${light ? 'light' : 'dark'})`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 800 })
      await open(page, 'c-dev', light ? 'en' : 'ko')
      await page.evaluate((on) => document.documentElement.classList.toggle('light', on), light)
      await row(page, 'remote', 'backup.tar.gz').click()
      await side(page, 'remote')
        .getByRole('button', { name: light ? 'Download' : '내려받기' })
        .click()
      await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
      const fits = await page.locator('.rf-head, .rf-path, .rf-row, .rf-transfer, .rf-side').evaluateAll((all) =>
        all.every((el) => {
          const { left, right } = el.getBoundingClientRect()
          return left >= 0 && right <= innerWidth && el.scrollWidth <= el.clientWidth + 1
        }),
      )
      await page.screenshot({ path: info.outputPath('files.png') })
      expect(fits).toBe(true)
    })
