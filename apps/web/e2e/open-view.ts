import type { Page } from '@playwright/test'

/** + 메뉴에서 작업 화면을 연다. */
export async function openView(page: Page, name: string) {
  await page
    .getByRole('button', { name: /^(새 탭|New tab)$/ })
    .first()
    .click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
