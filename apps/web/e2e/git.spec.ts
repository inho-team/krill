import { expect, test } from '@playwright/test'
import { E2E_URL } from './real-env.js'

// 실제 서버 + 적합성 시험 기기의 orca. 시험 워크트리에서만 파일을 만들고 커밋한다.
test.skip(!process.env.PITTER_E2E_HOST, 'PITTER_E2E_HOST가 없으면 건너뛴다')

const windows = process.env.PITTER_E2E_WINDOWS === '1'
const name = `e2e-${Date.now().toString(36)}.txt`
const makeFile = windows
  ? `Set-Content -NoNewline -Path ${name} -Value "krill-e2e\`n"`
  : `printf 'krill-e2e\\n' > ${name}`

test('git panel stages, commits and files panel shows the file', async ({ page }) => {
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()

  // 시험 워크트리에 터미널로 파일을 만든다.
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Terminal/ }).click()
  await expect(page.locator('.xterm')).toHaveCount(1, { timeout: 15_000 })
  await page.locator('.xterm').last().click()
  await page.keyboard.type(makeFile)
  await page.keyboard.press('Enter')

  await page.getByRole('tab', { name: /^Git/ }).click()
  const panel = page.locator('[data-panel="git"]')
  const box = panel.getByRole('checkbox', { name })
  await expect(box).toBeVisible({ timeout: 20_000 })
  await expect(box).not.toBeChecked()
  await box.click()
  await expect(box).toBeChecked({ timeout: 15_000 })

  await panel.getByLabel('Commit message').fill(`e2e: add ${name}`)
  await panel.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect(panel.getByText('✓ Committed')).toBeVisible({ timeout: 15_000 })
  await expect(panel.locator('[data-commit]').first()).toContainText(`e2e: add ${name}`, { timeout: 15_000 })
  await expect(box).toHaveCount(0)

  // Files 탭에서 파일을 열면 내용이 보인다.
  await page.getByRole('tab', { name: 'Files' }).click()
  await page.locator(`[data-file-row="${name}"]`).click()
  await expect(page.locator(`[data-file-view="${name}"]`)).toContainText('krill-e2e', { timeout: 15_000 })
})
