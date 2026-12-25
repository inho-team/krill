import { expect, test, type Page } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// 실제 서버 + 적합성 시험 기기의 orca. 시험 워크트리에서만 터미널을 만든다.
test.skip(
  !process.env.PITTER_E2E_HOST || process.env.PITTER_E2E_WINDOWS === '1',
  'POSIX 셸이 있는 시험 기기가 필요하다',
)

const mac = process.platform === 'darwin'
const mod = mac ? 'Meta' : 'Control'
const rows = (page: Page) => page.locator('.xterm-rows:visible').last()
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab')

async function newTab(page: Page, mark: string) {
  const before = await tabs(page).count()
  await page.getByRole('button', { name: 'New tab', exact: true }).click()
  await page.getByRole('menuitem', { name: /Terminal/ }).click()
  // 뜨기 전에 치면 앞 탭의 셸로 간다.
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

test('나눈 칸은 지금 폴더에서 열린다', async ({ page }) => {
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

test('닫은 탭을 되살리면 하던 셸로 돌아간다', async ({ page }) => {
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

test('이름을 바꾸면 orca의 이름이 바뀌고, 비우면 돌아온다', async ({ page }) => {
  await open(page)
  const before = await tabs(page).first().innerText()
  await tabs(page).first().dblclick()
  await page.getByRole('textbox', { name: 'Rename' }).fill('빌드 서버')
  await page.keyboard.press('Enter')
  await expect(tabs(page).first()).toHaveText('빌드 서버', { timeout: 15_000 })
  await page.reload()
  await expect(tabs(page).first()).toHaveText('빌드 서버', { timeout: 20_000 })
  await tabMenu(page, 0, 'Rename')
  await page.getByRole('textbox', { name: 'Rename' }).fill('')
  await page.keyboard.press('Enter')
  await expect(tabs(page).first()).not.toHaveText('빌드 서버', { timeout: 15_000 })
  expect(before.length).toBeGreaterThan(0)
})

test('프로그램이 돌면 끝내기 전에 묻고, 쉬는 셸은 바로 끝낸다', async ({ page }) => {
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
  // orca는 마지막 판정을 1초쯤 기억한다.
  await page.waitForTimeout(1500)
  await tabMenu(page, 0, 'Close terminal')
  await expect(tabs(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(ask).toHaveCount(0)
})

test('Ctrl+Tab과 숫자로 탭을 옮기고, 다른 탭의 벨을 보인다', async ({ page }) => {
  await open(page)
  await run(page, "(sleep 4; printf '\\a') &")
  await newTab(page, 'two')
  await newTab(page, 'three')
  const selected = () => tabs(page).evaluateAll((all) => all.findIndex((t) => t.ariaSelected === 'true'))
  await expect(page.getByRole('img', { name: 'Bell rang' })).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press(mac ? 'Control+1' : 'Alt+1')
  await expect.poll(selected).toBe(0)
  await expect(page.getByRole('img', { name: 'Bell rang' })).toHaveCount(0)
  // 최근 순서는 1, 3, 2다. 한 번이면 3으로 간다.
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
