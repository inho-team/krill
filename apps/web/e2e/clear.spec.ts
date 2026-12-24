import { expect, test } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// 실제 에이전트 채팅에서 /clear가 바로 끝나고, 그 뒤에 만든 그림도 뜨는지 본다.
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'PITTER_E2E_AGENT=1이 없으면 건너뛴다')
test.setTimeout(240_000)

test('/clear는 대화를 비우고 다음 그림이 뜬다', async ({ page }) => {
  const box = page.getByRole('textbox', { name: /anything/ })
  const send = page.getByRole('button', { name: 'Send' })
  const say = async (text: string) => {
    await box.fill(text)
    await box.press('Enter')
  }
  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  try {
    await say('Reply with exactly the word: PONG')
    await expect(page.locator('.md', { hasText: 'PONG' })).toBeVisible({ timeout: 60_000 })
    await expect(send).toBeVisible({ timeout: 30_000 })

    await say('/clear')
    await expect(page.getByText('Context cleared')).toBeVisible({ timeout: 20_000 })
    await expect(send).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)

    await say('서울 31ms, 도쿄 82ms를 차트로 보여 줘')
    const visual = page.locator('[data-item="visual"]')
    await expect(visual).toBeVisible({ timeout: 120_000 })
    await expect(visual.frameLocator('iframe').locator('body')).toContainText('도쿄')
    await expect(send).toBeVisible({ timeout: 60_000 })
  } finally {
    const tab = page.locator('[data-tab]').filter({ has: page.getByRole('tab') })
    await tab
      .first()
      .click({ button: 'right', timeout: 3_000 })
      .catch(() => undefined)
    await page
      .getByRole('menuitem', { name: 'Close session' })
      .click({ timeout: 3_000 })
      .catch(() => undefined)
  }
})
