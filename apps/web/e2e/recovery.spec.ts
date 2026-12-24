import { expect, test, type WebSocketRoute } from '@playwright/test'
import { E2E_URL } from './real-env.js'

test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', '실제 시험 기기가 필요하다')

test('restores the active session and terminal, then resumes after socket loss', async ({ page }) => {
  test.setTimeout(120000)
  let socket: WebSocketRoute | undefined
  let snapshots = 0
  let creates = 0
  const sessions = new Set<string>()
  await page.routeWebSocket(/\/api\/v1\/ws\?/, (ws) => {
    socket = ws
    const server = ws.connectToServer()
    ws.onMessage((data) => {
      const m = JSON.parse(String(data))
      if (m.type === 'agent.create') creates++
      server.send(data)
    })
    server.onMessage((data) => {
      const m = JSON.parse(String(data))
      if (m.type === 'agent.snapshot') {
        snapshots++
        sessions.add(m.sessionId)
      }
      ws.send(data)
    })
  })
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: 'krill-conf-' }).first()
  await wt.click({ timeout: 20000 })
  const open = page.getByRole('button', { name: 'New tab', exact: true })
  await open.click()
  await page.getByRole('menuitem', { name: /Terminal/ }).click()
  const term = page.locator('.xterm')
  await term.click()
  await page.keyboard.type('echo recovery-$((20+22))')
  await page.keyboard.press('Enter')
  await expect(page.locator('.xterm-rows')).toContainText('recovery-42', { timeout: 15000 })
  await open.click()
  const codex = process.env.PITTER_E2E_CODEX === '1'
  await page
    .getByRole('menuitem', { name: codex ? /^Codex/ : /Claude Code/ })
    .first()
    .click()
  if (codex) {
    await page.getByRole('button', { name: 'Model', exact: true }).click()
    const choices = page.getByRole('menuitemradio')
    await choices
      .filter({ hasText: /6\.3.*astra/i })
      .first()
      .click({ timeout: 15000 })
    await choices
      .filter({ hasText: /medium/i })
      .first()
      .click()
  }
  const box = page.getByRole('textbox', { name: /anything/ })
  const answer = (word: string) => page.locator('[data-item="answer"]').filter({ hasText: word })
  async function say(word: string) {
    await box.fill('Reply with only the word ' + word)
    await box.press('Enter')
    await expect(answer(word)).toHaveCount(1, { timeout: 40000 })
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  }
  await say('CORAL')
  await page.reload()
  await expect(answer('CORAL')).toBeVisible({ timeout: 20000 })
  const tabs = page.locator('[data-tab] [role="tab"]')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  const before = snapshots
  await socket!.close({ code: 4000, reason: 'connection test' })
  await expect.poll(() => snapshots, { timeout: 15000 }).toBeGreaterThan(before)
  await say('REEF')
  expect(creates).toBe(1)
  expect(sessions.size).toBe(1)
  await expect(answer('CORAL')).toHaveCount(1)
  await tabs.first().click()
  await expect(page.locator('.xterm-rows')).toContainText('recovery-42', { timeout: 15000 })
  await tabs.last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close session' }).click()
  await expect(tabs).toHaveCount(1)
  await page.reload()
  await expect(term).toBeVisible({ timeout: 15000 })
  await expect(tabs).toHaveCount(1)
})
