import { registerMarkdownKeys } from './markdown-key-cases.js'
import { registerChatShortcuts } from './chat-shortcut-cases.js'
import { registerAgentLayoutTests } from './agent-layout-cases.js'
import { registerAgentComposerTests } from './agent-composer-cases.js'
import { registerAgentInteractionsTests } from './agent-interactions-cases.js'

import { test, expect } from '@playwright/test'
import { openMember } from './open-member.js'
registerAgentLayoutTests()
registerAgentComposerTests()
registerAgentInteractionsTests()
registerChatShortcuts()
registerMarkdownKeys()

test('답변별 활동을 펼치고 변경 파일과 PR을 독립적으로 숨기고 복원한다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=ko&chat=activity')
  await openMember(page, 1440)
  const card = page.locator('.turn-activity')
  await expect(card.getByText('변경 파일 1개')).toBeVisible()
  await expect(card.locator('summary')).toContainText('+1 −1')
  await card.locator('summary').click()
  await expect(card.locator('pre')).toContainText('+after')
  await expect(card.getByRole('link')).toHaveAttribute('href', 'https://github.com/example/pitter/pull/42')
  await card.screenshot({ path: 'test-results/settings-ko-turnActivity.png' })
  await card.getByText('변경 파일 요약 숨기기').click()
  await expect(card.locator('summary')).toHaveCount(0)
  await card.getByText('PR 및 MR 요약 숨기기').click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.getByRole('button', { name: '채팅', exact: true }).click()
  await dialog.getByLabel('답변 아래에 변경 파일과 줄 수 표시').check()
  await dialog.getByLabel('새로 만든 GitHub PR과 GitLab MR 표시').check()
  await page.keyboard.press('Escape')
  await expect(card.locator('summary')).toBeVisible()
  await expect(card.getByRole('link')).toBeVisible()
})

test('일반 대화의 사본을 새 터미널 탭에서 연다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&device=1&lang=ko&soloChat')
  await page.getByRole('button', { name: '스페이스' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  await page.getByRole('button', { name: '새 탭' }).click()
  await page.getByRole('menuitem', { name: /Summarize the 0.3.1/ }).click()
  const fork = page.getByRole('button', { name: '터미널에서 사본 열기' })
  await expect(fork).toBeVisible()
  await page.screenshot({ path: 'test-results/settings-ko-terminalFork.png' })
  await fork.click()
  await expect(page.locator('[data-shortcut-keys]:visible')).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(3)
})
