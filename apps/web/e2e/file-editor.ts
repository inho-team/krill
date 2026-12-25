import { type Page } from '@playwright/test'
export async function openFiles(page: Page, width: number, theme = '') {
  await page.setViewportSize({ width, height: 844 })
  await page.goto(`/?mock=1&lang=ko${theme}`)
  if (width < 1100) await page.getByRole('button', { name: '왼쪽 패널 열기' }).click()
  await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
  if (width < 1100) {
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '오른쪽 패널 열기' }).click()
  }
  await page.getByRole('tab', { name: '파일' }).click()
}
export const row = (page: Page, path: string) => page.locator(`[data-file-row="${path}"]`)
export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
