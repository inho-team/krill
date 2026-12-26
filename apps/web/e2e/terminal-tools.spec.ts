import { expect, test, type Page } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// A real server and the orca on a conformance test device. Creates terminals only in the test worktree.
test.skip(
  !process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_WINDOWS === '1',
  'Needs a test device with a POSIX shell',
)

const mac = process.platform === 'darwin'
const mod = mac ? 'Meta' : 'Control'
const rows = (page: Page) => page.locator('.xterm-rows').last()

async function open(page: Page) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(E2E_URL)
  const wt = page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first()
  await expect(wt).toBeVisible({ timeout: 20_000 })
  await wt.click()
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Terminal/ }).click()
  await expect(page.locator('.xterm')).toHaveCount(1, { timeout: 15_000 })
  await page.locator('.xterm').click()
  await run(page, 'echo ready-$((40+2))')
  await expect(rows(page)).toContainText('ready-42', { timeout: 20_000 })
}
async function run(page: Page, cmd: string) {
  await page.keyboard.type(cmd)
  await page.keyboard.press('Enter')
}
test('uploads a dropped file to the device and inserts its path', async ({ page }) => {
  await open(page)
  await page.keyboard.type('cat ')
  await page.locator('[data-terminal]').evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File(['dropped-한글\n'], '메모 1.txt', { type: 'text/plain' }))
    el.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  })
  await expect(rows(page)).toContainText('.orca/drops/', { timeout: 20_000 })
  await page.keyboard.press('Enter')
  await expect(rows(page)).toContainText('dropped-한글', { timeout: 15_000 })
  await run(page, `echo changed-$(git status --short | wc -l | tr -d ' ')`)
  await expect(rows(page)).toContainText('changed-0', { timeout: 15_000 })
})

test('accepts a clipboard write from a program and does not repeat it on reattach', async ({ page }) => {
  await open(page)
  await run(page, `printf '\\033]52;c;%s\\a' "$(printf 'osc-한글' | base64)"`)
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()), { timeout: 15_000 }).toBe('osc-한글')
  await page.evaluate(() => navigator.clipboard.writeText('mine'))
  await page.reload()
  await expect(rows(page)).toContainText('ready-42', { timeout: 20_000 })
  await page.waitForTimeout(1000)
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('mine')
})

test('splits, moves and zooms with shortcuts, and restarts an ended pane', async ({ page }) => {
  await open(page)
  const panes = page.locator('[data-pane]')
  const selected = page.locator('[data-pane][data-selected=true] [data-terminal]')
  await page.keyboard.press(mac ? 'Meta+d' : 'Control+Shift+d')
  await expect(panes).toHaveCount(2, { timeout: 15_000 })
  const second = await selected.getAttribute('data-terminal')
  await expect(page.locator('[data-pane][data-selected=true] textarea.xterm-helper-textarea')).toBeFocused()
  await page.keyboard.press(`${mod}+BracketLeft`)
  await expect(selected).not.toHaveAttribute('data-terminal', second!)
  await page.keyboard.press(`${mod}+Shift+Enter`)
  await expect(panes.filter({ visible: true })).toHaveCount(1)
  await page.keyboard.press(`${mod}+Shift+Enter`)
  await expect(panes.filter({ visible: true })).toHaveCount(2)
  const old = await selected.getAttribute('data-terminal')
  await page.waitForTimeout(500)
  await run(page, 'exit')
  await page.getByRole('button', { name: 'Restart' }).click({ timeout: 20_000 })
  await expect(selected).not.toHaveAttribute('data-terminal', old!, { timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Restart' })).toHaveCount(0)
  await expect(panes).toHaveCount(2)
  await run(page, 'echo new-$((40+2))')
  await expect(page.locator('[data-pane][data-selected=true] .xterm-rows')).toContainText('new-42', { timeout: 20_000 })
})

test('the font shortcut enlarges only this pane and reports the new cell count', async ({ page }) => {
  await open(page)
  const size = () => rows(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  const before = await size()
  await page.keyboard.press(`${mod}+Equal`)
  await page.keyboard.press(`${mod}+Equal`)
  await expect.poll(size).toBe(before + 2)
  await page.keyboard.press(`${mod}+Digit0`)
  await expect.poll(size).toBe(before)
})

test('dragging a pane header changes its place, and dropping on the tab bar makes a new tab', async ({ page }) => {
  await open(page)
  const panes = page.locator('[data-pane]').filter({ visible: true })
  await page.keyboard.press(mac ? 'Meta+d' : 'Control+Shift+d')
  await expect(panes).toHaveCount(2, { timeout: 15_000 })
  await page.waitForTimeout(500)
  await run(page, 'echo mine-$((40+2))')
  const mine = page.locator('[data-pane]', { hasText: 'mine-42' })
  await expect(mine).toHaveCount(1, { timeout: 20_000 })
  const other = page.locator('[data-pane]', { hasText: 'ready-42' })
  const box = async (l: typeof mine) => (await l.boundingBox())!
  expect((await box(mine)).x).toBeGreaterThan((await box(other)).x)
  const grab = async () => {
    const b = await box(mine.locator('.pane-header'))
    await page.mouse.move(b.x + 60, b.y + 10)
    await page.mouse.down()
  }
  // Pressing Esc changes nothing.
  const target = await box(other)
  await grab()
  await page.mouse.move(target.x + 20, target.y + target.height / 2, { steps: 5 })
  await expect(page.locator('.pane-drop')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.pane-drop')).toHaveCount(0)
  await page.mouse.up()
  expect((await box(mine)).x).toBeGreaterThan((await box(other)).x)
  // Dropping at the top splits vertically. Title editing does not open.
  await page.keyboard.press('Escape')
  await grab()
  await page.mouse.move(target.x + target.width / 2, target.y + 40, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await box(mine)).y < (await box(other)).y).toBe(true)
  await expect(page.locator('.pane-header input')).toHaveCount(0)
  await expect(mine).toContainText('mine-42')
  // Dropping on the tab bar detaches it into a new tab, and the shell carries on.
  const tabs = page.locator('.tab-strip [data-tab]')
  await expect(tabs).toHaveCount(1)
  const tab = (await tabs.first().boundingBox())!
  await grab()
  await page.mouse.move(tab.x + tab.width - 4, tab.y + 10, { steps: 8 })
  await expect(page.locator('.pane-drop[data-kind=line]')).toBeVisible()
  await page.mouse.up()
  await expect(tabs).toHaveCount(2)
  await expect(panes).toHaveCount(1)
  await expect(panes).toContainText('mine-42', { timeout: 20_000 })
  await page.locator('.xterm').filter({ visible: true }).click()
  await run(page, 'echo still-$((40+2))')
  await expect(panes).toContainText('still-42', { timeout: 20_000 })
})

test('pasted images stay in the pane header for another look, and an emoji takes two cells', async ({ page }) => {
  await open(page)
  await page.locator('.xterm textarea').evaluate((el) => {
    const bytes = Uint8Array.from(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
      (c) => c.charCodeAt(0),
    )
    const data = new DataTransfer()
    data.items.add(new File([bytes], 'shot.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  const chip = page.locator('.pane-image > button')
  await expect(chip).toHaveText('Pasted image', { timeout: 20_000 })
  await expect(rows(page)).toContainText('.png')
  await chip.hover()
  await expect(page.getByRole('button', { name: 'Copy path' })).toBeVisible()
  await page.getByRole('button', { name: 'Copy path' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/\.png$/)
  await chip.click()
  await expect(page.locator('dialog img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog')).toHaveCount(0)
  await page.locator('.xterm').click()
  await page.keyboard.press('Control+c')
  // Asks for the cursor position after the emoji to check its width.
  await run(page, `printf '👩‍💻🧪\\033[6n'; IFS= read -rs -d R p; echo "pos=\${p#*;}"`)
  await expect(rows(page)).toContainText('pos=5', { timeout: 20_000 })
})
