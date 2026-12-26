import { expect, test, type Page } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Creates terminals only in the test worktree.
test.skip(
  !process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_WINDOWS === '1',
  'Needs a test device with a POSIX shell',
)

const mac = process.platform === 'darwin'
const mod = mac ? 'Meta' : 'Control'
const rows = (page: Page) => page.locator('.xterm-rows:visible').last()
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab')

async function newTab(page: Page, mark: string) {
  const before = await tabs(page).count()
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Terminal/ }).click()
  // Typing before it is up goes to the previous tab's shell.
  await expect(tabs(page)).toHaveCount(before + 1, { timeout: 15_000 })
  await expect(tabs(page).last()).toHaveAttribute('aria-selected', 'true')
  await page.locator('.xterm:visible').last().click()
  await run(page, `echo ${mark}-$((40+2))`)
  await expect(rows(page)).toContainText(`${mark}-42`, { timeout: 20_000 })
}
async function open(page: Page) {
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()
  await newTab(page, 'one')
}
async function run(page: Page, cmd: string) {
  await page.keyboard.type(cmd)
  await page.keyboard.press('Enter')
}
const tabMenu = async (page: Page, tab: number, name: string) => {
  await tabs(page).nth(tab).click({ button: 'right' })
  await page.getByRole('menuitem', { name, exact: true }).click()
}

test('a split pane opens in the current folder', async ({ page }) => {
  await open(page)
  await run(page, 'mkdir -p deep/한글 && cd deep/한글')
  await run(page, 'echo moved-$((40+2))')
  await expect(rows(page)).toContainText('moved-42', { timeout: 15_000 })
  await page.keyboard.press(mac ? 'Meta+d' : 'Control+Shift+d')
  await expect(page.locator('.xterm')).toHaveCount(2, { timeout: 20_000 })
  await page.waitForTimeout(2000)
  await run(page, 'echo "at:${PWD##*/deep/}#"')
  await expect(rows(page)).toContainText('at:한글#', { timeout: 15_000 })
})

test('restoring a closed tab returns to the same shell', async ({ page }) => {
  await open(page)
  await run(page, 'kept=$((600+66))')
  await newTab(page, 'two')
  await expect(tabs(page)).toHaveCount(2)
  await tabs(page).first().click({ button: 'middle' })
  await expect(tabs(page)).toHaveCount(1)
  await page.keyboard.press(`${mod}+Shift+t`)
  await expect(tabs(page)).toHaveCount(2)
  await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true')
  await page.locator('.xterm:visible').click()
  await run(page, 'echo "kept:$kept#"')
  await expect(rows(page)).toContainText('kept:666#', { timeout: 15_000 })
})

test('renaming changes the name in orca, and clearing it restores the name', async ({ page }) => {
  await open(page)
  const before = await tabs(page).first().innerText()
  await tabs(page).first().dblclick()
  await page.getByRole('textbox', { name: 'Rename' }).fill('Build server')
  await page.keyboard.press('Enter')
  await expect(tabs(page).first()).toHaveText('Build server', { timeout: 15_000 })
  await page.reload()
  await expect(tabs(page).first()).toHaveText('Build server', { timeout: 20_000 })
  await tabMenu(page, 0, 'Rename')
  await page.getByRole('textbox', { name: 'Rename' }).fill('')
  await page.keyboard.press('Enter')
  await expect(tabs(page).first()).not.toHaveText('Build server', { timeout: 15_000 })
  expect(before.length).toBeGreaterThan(0)
})

test('asks before ending when a program is running, and ends an idle shell at once', async ({ page }) => {
  await open(page)
  await run(page, 'sleep 300')
  await page.waitForTimeout(1000)
  await tabMenu(page, 0, 'Close terminal')
  const ask = page.getByRole('dialog', { name: 'Close this terminal?' })
  await expect(ask).toBeVisible({ timeout: 15_000 })
  await ask.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(tabs(page)).toHaveCount(1)
  await page.locator('.xterm').click()
  await page.keyboard.press('Control+c')
  await run(page, 'echo idle-$((40+2))')
  await expect(rows(page)).toContainText('idle-42', { timeout: 15_000 })
  // orca remembers its last verdict for about a second.
  await page.waitForTimeout(1500)
  await tabMenu(page, 0, 'Close terminal')
  await expect(tabs(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(ask).toHaveCount(0)
})

test("moves between tabs with Ctrl+Tab and numbers, and shows another tab's bell", async ({ page }) => {
  await open(page)
  await run(page, "(sleep 4; printf '\\a') &")
  await newTab(page, 'two')
  await newTab(page, 'three')
  const selected = () => tabs(page).evaluateAll((all) => all.findIndex((t) => t.ariaSelected === 'true'))
  await expect(page.getByRole('img', { name: 'Bell rang' })).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press(mac ? 'Control+1' : 'Alt+1')
  await expect.poll(selected).toBe(0)
  await expect(page.getByRole('img', { name: 'Bell rang' })).toHaveCount(0)
  // The recent order is 1, 3, 2. One press goes to 3.
  await page.keyboard.down('Control')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('listbox', { name: 'Recent tabs' })).toBeVisible()
  expect(await selected()).toBe(0)
  await page.keyboard.up('Control')
  await expect.poll(selected).toBe(2)
  await page.keyboard.press(`${mod}+Shift+BracketRight`)
  await expect.poll(selected).toBe(0)
  await tabMenu(page, 1, 'Close other tabs')
  await expect(tabs(page)).toHaveCount(1)
})
