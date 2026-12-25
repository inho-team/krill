import { expect, type Page } from '@playwright/test'

/** 화면 폭에 맞는 길로 팀원의 채팅을 연다. */
export async function openMember(page: Page, width: number) {
  if (width === 390) {
    await page.getByRole('button', { name: /Bots/ }).click()
    const member = page.locator('[data-member="m1"]')
    await expect(member).toHaveCount(1)
    await member.click()
    return
  }
  // 좁은 창의 왼쪽 패널은 서랍이라 레일에서 연다.
  if (width === 820) await page.getByRole('navigation').getByRole('button', { name: 'Bots' }).click()
  else await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
}
