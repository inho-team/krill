import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { loadDevHost, prepareDevHome } from '../../../packages/orca-client/conformance/dev-hosts.js'
import { SCRATCH_REPO } from '../../../packages/orca-client/conformance/scratch.js'
import {
  closeAgentSession,
  createEmptyAgentSession,
  listRepos,
  listWorktrees,
} from '../../../packages/orca-client/src/index.js'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

const host = process.env.PITTER_E2E_HOST
test.skip(!host || !process.env.PITTER_E2E_PORT, 'Needs a real test server running on a separate port.')

// Checks the real Orca subscription, empty history and composer without sending a first request.
test('opens the command list after connecting to a real empty chat and keeps a Hangul draft', async ({ page }) => {
  test.setTimeout(90000)
  prepareDevHome()
  const conn = loadDevHost(host!)
  const repo = (await listRepos(conn)).find((r) => r.path.replaceAll('\\', '/').endsWith('/' + SCRATCH_REPO))
  if (!repo) throw new Error('No test repository.')
  const { worktrees } = await listWorktrees(conn, repo.id)
  const matches = worktrees.filter(
    (w) => !w.isMain && w.repoId === repo.id && w.path.replaceAll('\\', '/').split('/').at(-1)?.startsWith(E2E_SCRATCH),
  )
  if (matches.length !== 1) throw new Error('Exactly one test worktree is needed on this port.')
  const sessionId = 'krill-' + randomUUID()
  await createEmptyAgentSession(conn, { worktreeId: matches[0]!.id, agent: 'claude', sessionId })
  try {
    let connection = 0
    let attached = 0
    let sent = false
    let catalog = false
    let disconnect: (() => void) | undefined
    await page.routeWebSocket(/./, (socket) => {
      const id = ++connection
      const server = socket.connectToServer()
      server.onMessage((data) => {
        if (typeof data === 'string' && data.includes(sessionId)) {
          const frame = JSON.parse(data)
          if (frame.sessionId === sessionId && frame.type === 'agent.snapshot') {
            attached = id
            disconnect = () => {
              void socket.close({ code: 4000 })
              void server.close({ code: 4000 })
            }
          }
          if (frame.sessionId === sessionId && frame.type === 'agent.commandsResult') catalog = true
        }
        socket.send(data)
      })
      socket.onMessage((data) => {
        if (typeof data === 'string' && /"agent[.](send|create)"/.test(data)) sent = true
        server.send(data)
      })
    })
    await page.goto(E2E_URL)
    await page.getByRole('button', { name: 'Spaces', exact: true }).click()
    const row = page.locator(`[data-kind="agent"][data-session="${sessionId}"]`)
    await expect(row).toHaveCount(1, { timeout: 20000 })
    await row.locator('button').first().click()
    await expect.poll(() => attached, { timeout: 15000 }).toBeGreaterThan(0)
    const pane = page.locator('[data-agent-pane]')
    await expect(pane).toContainText('Start the conversation below.')
    const input = pane.locator('[data-composer] textarea')
    await input.fill('/')
    await expect(pane.getByRole('option').first()).toBeVisible({ timeout: 15000 })
    await expect.poll(() => catalog, { timeout: 15000 }).toBe(true)
    await input.press('Escape')
    await input.fill('한글 초안')
    await page.setViewportSize({ width: 820, height: 760 })
    await expect(input).toHaveValue('한글 초안')
    const before = attached
    disconnect!()
    await expect.poll(() => attached, { timeout: 20000 }).toBeGreaterThan(before)
    await expect(input).toHaveValue('한글 초안')
    await expect(pane).toContainText('Start the conversation below.')
    expect(sent).toBe(false)
  } finally {
    await closeAgentSession(conn, sessionId)
  }
})
