import { expect, test } from '@playwright/test'
import { openView } from './open-view.js'

// 가짜 API로 작업 현장을 확인한다(+ 메뉴, 바뀌는 카드, 거르기, 답하러 가기).
test('work floor shows live cards and opens the chat that needs an answer', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&workSample=1')
  await openView(page, 'Work floor')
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
  await expect(page.getByRole('tab', { name: 'Work floor' })).toHaveAttribute('aria-selected', 'true')
})

test('a render started by hand gets its own card and opens in the videos tab', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await openView(page, 'Videos')
  const dlg = page.getByRole('region', { name: 'Videos' })
  await dlg.getByRole('button', { name: 'New render' }).click()
  await dlg.getByLabel('Episode file').fill('/projects/videos/hello/episode.json')
  await dlg.getByRole('button', { name: 'Check' }).click()
  await dlg.getByRole('button', { name: 'Start render' }).click()
  await openView(page, 'Work floor')
  await page.getByRole('button', { name: 'Videos: Open video' }).click()
  await expect(dlg).toBeVisible()
})

test('작업 현장에 다녀온 뒤 일반 채널에서 다시 연 채팅은 그 채널로 돌아간다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await openView(page, '작업 현장')
  await page.locator('.work-card[data-state=attention] button').click()
  await page.getByRole('button', { name: '← 작업 현장' }).click()
  await page.locator('.ch-row').filter({ hasText: '하린' }).click()
  await page.locator('[data-session]').first().click()
  await page.getByRole('button', { name: '← 하린' }).click()
  await expect(page.locator('.room-compose')).toBeVisible()
})
