import { expect, test, webkit, type Browser, type Page, type WebSocketRoute } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Answers questions and handles the queue in a real Claude session in the test worktree.
// A wide window (Chromium) and a phone-width window (WebKit) view the same session.
test.skip(!process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_AGENT !== '1', 'Skipped without PITTER_E2E_AGENT=1')
test.describe.configure({ mode: 'serial' })
test.setTimeout(240_000)

let wide: Page
let phone: Page
let safari: Browser
/** When on, cuts the connection right after the phone sends an answer and before the server responds. */
let cutOnAnswer = false
let cuts = 0

const composer = (p: Page) => p.locator('[data-composer] textarea')
const question = (p: Page) => p.locator('[data-item="question"]').last()
const answer = (p: Page, text: string | RegExp) => p.locator('[data-item="answer"]').filter({ hasText: text })
const slow = { timeout: 120_000 }

async function say(p: Page, text: string) {
  await composer(p).fill(text)
  await composer(p).press('Enter')
  await expect(composer(p)).toHaveValue('')
}
const ask = (a: string, b: string) =>
  `Use your ask-the-user question tool to ask me exactly one single-choice question with two options labeled ${a} and ${b}. ` +
  'After I answer, reply with only: PICKED <the label>.'

test.beforeAll(async ({ browser }) => {
  wide = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  safari = await webkit.launch()
  phone = await safari.newPage({ viewport: { width: 390, height: 844 } })
  await phone.routeWebSocket(/./, (ws: WebSocketRoute) => {
    const server = ws.connectToServer()
    server.onMessage((m) => ws.send(m))
    ws.onMessage((m) => {
      server.send(m)
      if (!cutOnAnswer || !String(m).includes('"agent.answer"')) return
      cutOnAnswer = false
      cuts++
      // Passes the answer to the server and cuts only the connection to the screen.
      server.onMessage(() => undefined)
      void ws.close({ code: 4000 })
    })
  })
})

test.afterAll(async () => {
  await wide
    .locator('[data-tab]')
    .first()
    .click({ button: 'right', timeout: 3_000 })
    .catch(() => undefined)
  await wide
    .getByRole('menuitem', { name: 'Close session' })
    .click({ timeout: 3_000 })
    .catch(() => undefined)
  await wide.close()
  await safari.close()
})

test('an answer given on one screen shows on the other', async () => {
  await wide.goto(E2E_URL)
  const wt = wide.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()
  await wide.getByRole('button', { name: 'New tab', exact: true }).click()
  await wide.getByRole('menuitem', { name: /Claude Code/ }).click({ timeout: 20_000 })
  await say(wide, ask('APPLE-17', 'MANGO-23'))
  await expect(question(wide)).toContainText('MANGO-23', slow)

  await phone.goto(E2E_URL)
  await phone.getByRole('button', { name: 'Spaces' }).click()
  await phone
    .getByRole('button', { name: /Use your ask/ })
    .first()
    .click({ timeout: 20_000 })
  await expect(question(phone)).toContainText('APPLE-17', { timeout: 20_000 })

  await question(wide).getByText('MANGO-23', { exact: true }).click()
  await finish(wide)
  await expect(question(phone)).toContainText('Answered: MANGO-23', { timeout: 30_000 })
  await expect(answer(wide, /PICKED.*MANGO-23/)).toBeVisible(slow)
})

/** A question with a free text field needs Send after a choice. */
async function finish(p: Page) {
  const send = question(p).getByRole('button', { name: 'Send answer' })
  if (await send.count()) await send.click()
}

test('shows the right result after reconnecting when the connection drops as an answer is sent', async () => {
  await say(wide, ask('RIVER-5', 'STONE-8'))
  await expect(question(phone)).toContainText('STONE-8', slow)
  cutOnAnswer = true
  await question(phone).getByText('STONE-8', { exact: true }).click()
  await finish(phone)
  await expect.poll(() => cuts).toBe(1)
  await expect(question(phone)).toContainText('Answered: STONE-8', { timeout: 30_000 })
  await expect(question(wide)).toContainText('Answered: STONE-8', { timeout: 30_000 })
  await expect(answer(phone, /PICKED.*STONE-8/)).toBeVisible(slow)
  await expect(answer(phone, /PICKED.*STONE-8/)).toHaveCount(1)
})

test('editing and removing messages sent during work delivers only the edited one', async () => {
  await say(
    wide,
    'Run exactly this shell command in the foreground and wait for it: sleep 25. Then reply with only SLEPT.',
  )
  const stop = wide.getByRole('button', { name: /^Stop/ })
  await expect(stop).toBeVisible(slow)
  const allow = wide.locator('[data-item="approval"]').getByRole('button', { name: /^(Allow|Yes|Approve)/ })
  await expect(allow.or(wide.getByText(/sleep 25/).nth(1)).first()).toBeVisible(slow)
  if (await allow.count()) await allow.first().click()

  await say(wide, 'Reply with only FIRST-1.')
  await say(phone, 'Reply with only SECOND-2.')
  const cards = (p: Page) => p.locator('[data-queued]')
  for (const p of [wide, phone]) {
    await expect(cards(p)).toHaveCount(2, { timeout: 15_000 })
    await expect(cards(p).nth(0)).toContainText('FIRST-1')
    await expect(cards(p).nth(1)).toContainText('SECOND-2')
  }
  const actions = cards(phone).nth(0)
  await actions.getByRole('button', { name: 'Message actions' }).click()
  await actions.getByRole('button', { name: 'Edit' }).click()
  await actions.getByRole('textbox').fill('Reply with only EDITED-9.')
  await actions.getByRole('button', { name: 'Save' }).click()
  await expect(cards(wide).nth(0)).toContainText('EDITED-9', { timeout: 15_000 })
  await cards(wide).nth(1).getByRole('button', { name: 'Remove' }).click()
  await expect(cards(phone)).toHaveCount(1, { timeout: 15_000 })

  await expect(answer(phone, /EDITED-9/)).toBeVisible(slow)
  await expect(cards(wide)).toHaveCount(0)
  const said = await wide.getByRole('log').innerText()
  expect(said).not.toMatch(/FIRST-1|SECOND-2/)
})

test('rejecting on the approval card does not run the command, and allowing runs it', async () => {
  await expect(wide.getByRole('button', { name: /^Stop/ })).toHaveCount(0, slow)
  await wide.getByRole('button', { name: 'Permissions' }).click()
  await wide.getByRole('menuitemradio', { name: /Always ask/ }).click()
  await expect(wide.getByRole('button', { name: 'Permissions' })).toHaveAccessibleName('Permissions Always ask', {
    timeout: 15_000,
  })
  const card = (p: Page) => p.locator('[data-item="approval"]').last()
  const run = (dir: string) =>
    say(
      wide,
      `Run exactly this one shell command: mkdir ${dir} && echo made-$((40+2))-${dir}. If it is refused, do not retry and reply with only REFUSED-${dir}. If it succeeds, reply with only its output.`,
    )
  await run('probe-no')
  await expect(card(phone)).toContainText('probe-no', slow)
  await card(phone)
    .getByRole('button', { name: /^(Deny|Reject|No)\b/ })
    .click()
  await expect(answer(wide, 'REFUSED-probe-no')).toBeVisible(slow)
  await run('probe-yes')
  await expect(card(wide)).toContainText('probe-yes', slow)
  await card(wide)
    .getByRole('button', { name: /^(Allow|Yes|Approve)\b/ })
    .first()
    .click()
  await expect(answer(phone, 'made-42-probe-yes')).toBeVisible(slow)
  await expect(answer(phone, 'made-42-probe-no')).toHaveCount(0)
})
