import { expect, test, type Page } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// 실제 서버 + 적합성 시험 기기의 orca. 시험 워크트리에서만 터미널을 만든다.
test.skip(
  !process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_WINDOWS === '1',
  'POSIX 셸이 있는 시험 기기가 필요하다',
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
test('끌어 놓은 파일을 기기에 올리고 그 경로를 넣는다', async ({ page }) => {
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

test('프로그램이 보낸 클립보드 쓰기를 받고, 다시 붙을 때는 되풀이하지 않는다', async ({ page }) => {
  await open(page)
  await run(page, `printf '\\033]52;c;%s\\a' "$(printf 'osc-한글' | base64)"`)
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()), { timeout: 15_000 }).toBe('osc-한글')
  await page.evaluate(() => navigator.clipboard.writeText('mine'))
  await page.reload()
  await expect(rows(page)).toContainText('ready-42', { timeout: 20_000 })
  await page.waitForTimeout(1000)
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('mine')
})

test('단축키로 나누고 옮기고 확대하고, 끝난 칸을 다시 시작한다', async ({ page }) => {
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

test('글꼴 단축키는 이 칸만 키우고 칸 수를 다시 알린다', async ({ page }) => {
  await open(page)
  const size = () => rows(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  const before = await size()
  await page.keyboard.press(`${mod}+Equal`)
  await page.keyboard.press(`${mod}+Equal`)
  await expect.poll(size).toBe(before + 2)
  await page.keyboard.press(`${mod}+Digit0`)
  await expect.poll(size).toBe(before)
})
