import { expect, test } from '@playwright/test'
import { openView } from './open-view.js'

// 가짜 API로 영상 화면을 확인한다(+ 메뉴, 작업 목록, 새 렌더).
test('videos tab lists jobs and plays a finished render', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await openView(page, 'Videos')
  const dlg = page.getByRole('region', { name: 'Videos' })
  const rows = dlg.locator('[data-job]')
  // 새것이 위다.
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('prices')
  await expect(rows.nth(0)).toContainText('Failed · Final copy')
  await expect(dlg.getByLabel('Engine output')).toContainText('unknown field')
  await rows.nth(1).click()
  await expect(dlg.locator('video')).toHaveAttribute('src', /\/video-file\/mock-v-done-out\.mp4$/)
  await expect(dlg.getByRole('list', { name: 'Files' }).getByRole('listitem')).toHaveCount(5)
  await page.getByRole('button', { name: 'Close Videos tab' }).click()
  await expect(dlg).toHaveCount(0)
})

test('a new render needs a passing check and then shows progress', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await openView(page, 'Videos')
  const dlg = page.getByRole('region', { name: 'Videos' })
  await dlg.getByRole('button', { name: 'New render' }).click()
  const start = dlg.getByRole('button', { name: 'Start render' })
  await expect(start).toBeDisabled()
  await dlg.getByLabel('Episode file').fill('/projects/videos/broken/episode.json')
  await dlg.getByRole('button', { name: 'Check' }).click()
  await expect(dlg.getByRole('list', { name: 'Problems' })).toContainText('Scene 3: unknown field')
  await expect(start).toBeDisabled()
  await dlg.getByLabel('Episode file').fill('/projects/videos/news/episode.json')
  await dlg.getByRole('button', { name: 'Check' }).click()
  await expect(dlg.getByRole('status')).toContainText('Ready to render')
  await start.click()
  const row = dlg.locator('[data-job="v-new-1"]')
  await expect(row).toContainText('Rendering')
  await expect(row.getByRole('progressbar')).toBeVisible()
  await expect(row).toContainText('Done', { timeout: 10_000 })
  // 자리는 그대로 맨 위다.
  await expect(dlg.locator('[data-job]').first()).toHaveAttribute('data-job', 'v-new-1')
  await expect(dlg.locator('video')).toBeVisible()
})
