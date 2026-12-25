import { expect, test, type Page } from '@playwright/test'

// 가짜 API로 서버 파일 화면을 확인한다(끌어다 놓기, 겹침, 글 고치기, 지우기, 넘침).
const open = async (page: Page, id = 'c-dev', lang = 'ko') => {
  await page.goto(`/?mock=1&lang=${lang}`)
  await page.getByRole('button', { name: lang === 'ko' ? '연결' : 'Connections', exact: true }).click()
  await page.locator(`[data-connection="${id}"] .cn-open`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: lang === 'ko' ? '파일 열기' : 'Open files' }).click()
}
const side = (page: Page, at: 'local' | 'remote') => page.locator(`[data-side="${at}"]`)
const row = (page: Page, at: 'local' | 'remote', name: string) => side(page, at).locator(`[data-name="${name}"]`)

test('끌어다 놓아 올리고, 겹치는 이름은 묻는다', async ({ page }, info) => {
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

test('서버의 글을 편집기로 열어 저장하고, 저장하지 않고 닫으면 묻는다', async ({ page }, info) => {
  await open(page)
  await row(page, 'remote', 'notes.txt').dblclick()
  const editor = page.getByRole('textbox', { name: 'notes.txt 편집기' })
  await expect(editor).toContainText('배포 순서')
  await editor.click()
  await page.keyboard.type('확인함 ')
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('editor.png') })
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()
  await editor.click()
  await page.keyboard.type('더 ')
  await page.locator('.tab-strip').getByText('notes.txt').click({ button: 'middle' })
  await expect(page.getByRole('dialog')).toContainText('/home/dev/notes.txt')
})

test('운영 서버의 폴더는 이름을 적어야 지운다', async ({ page }, info) => {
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
    test(`폭 ${width}에서 넘치지 않는다(${light ? '밝은' : '어두운'} 화면)`, async ({ page }, info) => {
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
