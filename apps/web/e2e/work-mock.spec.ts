import { expect, test } from '@playwright/test'

// 가짜 API로 작업 현장을 확인한다(레일 단추, 바뀌는 카드, 거르기, 답하러 가기).
test('work floor shows live cards and opens the chat that needs an answer', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&workSample=1')
  await page.getByRole('button', { name: 'Work floor' }).click()
  const pane = page.getByRole('region', { name: 'Work floor' })
  await expect(pane.locator('.work-card')).toHaveCount(3)
  const files = pane.locator('.work-card').first().locator('.work-files')
  await expect(files).toContainText('src/Header.tsx')
  await expect(files).toContainText('2 more files')
  const before = await files.textContent()
  await expect.poll(() => files.textContent()).not.toBe(before)
  await pane.getByRole('button', { name: 'Needs you 1' }).click()
  await expect(pane.locator('.work-card')).toHaveCount(1)
  const card = pane.locator('.work-card')
  await card.getByRole('button', { name: /: Answer$/ }).click()
  await expect(pane).toHaveCount(0)
  await expect(page.locator('[data-agent-pane]:visible')).toHaveCount(1)
  await page.getByRole('button', { name: '← Work floor' }).click()
  await expect(pane.locator('.work-card').first()).toBeVisible()
  // 채널과 같은 층이라 탭 줄이 없다.
  await expect(page.locator('.workspace-tabs')).toHaveCount(0)
})

test('a render started by hand gets its own card and opens in the videos dialog', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Videos' }).click()
  const dlg = page.getByRole('dialog', { name: 'Videos' })
  await dlg.getByRole('button', { name: 'New render' }).click()
  await dlg.getByLabel('Episode file').fill('/projects/videos/hello/episode.json')
  await dlg.getByRole('button', { name: 'Check' }).click()
  await dlg.getByRole('button', { name: 'Start render' }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Work floor' }).click()
  await page.getByRole('button', { name: 'Videos: Open video' }).click()
  await expect(dlg).toBeVisible()
})

test('작업 현장에 다녀온 뒤 일반 채널에서 다시 연 채팅은 그 채널로 돌아간다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '작업 현장', exact: true }).click()
  await page.locator('.work-card[data-state=attention] button').click()
  await page.getByRole('button', { name: '← 작업 현장' }).click()
  await page.locator('.ch-row').filter({ hasText: '하린' }).click()
  await page.locator('[data-session]').first().click()
  await page.getByRole('button', { name: '← 하린' }).click()
  await expect(page.locator('.room-compose')).toBeVisible()
})
