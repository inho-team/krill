import { expect, test, type Page } from '@playwright/test'

// 가짜 API로 파일 편집(M4)을 확인한다. docs/install/mac-mini.md는 처음 저장할 때 에이전트가 먼저 고친 것처럼 답한다.
const shot = async (page: Page, name: string) => {
  if (process.env.KRILL_E2E_SHOTS) await page.screenshot({ path: `${process.env.KRILL_E2E_SHOTS}/${name}.png` })
}

async function openFiles(page: Page, width: number, theme = '') {
  await page.setViewportSize({ width, height: 844 })
  await page.goto(`/?mock=1&lang=ko${theme}`)
  if (width < 1100) await page.getByRole('button', { name: '왼쪽 패널 열기' }).click()
  await page.getByRole('button', { name: '├ docs/release-0.3.1-result' }).click()
  if (width < 1100) {
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '오른쪽 패널 열기' }).click()
  }
  await page.getByRole('tab', { name: '파일' }).click()
}
const row = (page: Page, path: string) => page.locator(`[data-file-row="${path}"]`)

for (const width of [820, 1440])
  test(`파일을 고치고 저장하고, 바뀐 파일은 덮어쓰지 않는다 (${width}px)`, async ({ page }) => {
    await openFiles(page, width)
    await row(page, 'docs').click()
    await row(page, 'docs/install').click()
    await row(page, 'docs/install/mac-mini.md').click()
    await page.getByRole('button', { name: '고치기', exact: true }).click()
    const editor = page.getByRole('textbox', { name: 'mac-mini.md 편집기' })
    await expect(editor).toBeFocused()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.type('내가 쓴 줄')
    await expect(page.getByRole('tab', { name: /mac-mini\.md/ }).getByRole('img')).toBeVisible()
    await shot(page, `m4-edit-${width}`)

    await page.keyboard.press('ControlOrMeta+s')
    const problem = page.getByRole('alert').filter({ hasText: '다른 곳에서 이 파일을 고쳤어요' })
    await expect(problem).toBeVisible()
    await expect(problem.getByText('- agent: install with the signed build')).toBeVisible()
    await shot(page, `m4-changed-${width}`)
    await problem.getByRole('button', { name: '내 글로 저장' }).click()
    await expect(problem).toBeHidden()
    await expect(page.getByRole('tab', { name: /mac-mini\.md/ }).getByRole('img')).toHaveCount(0)

    // 저장하지 않은 글은 묻지 않고 버리지 않는다.
    await editor.click()
    await page.keyboard.type('더 쓴 글')
    await page.getByRole('button', { name: '편집 끝내기' }).click()
    await shot(page, `m4-leave-${width}`)
    await page.getByRole('dialog').getByRole('button', { name: '계속 고치기' }).click()
    await page.getByRole('button', { name: /mac-mini\.md.*닫기/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: '저장', exact: true }).click()
    await expect(page.getByRole('tab', { name: /mac-mini\.md/ })).toHaveCount(0)
  })

test('편집기는 고칠 때만 받고, 창 폭을 바꿔도 쓰던 글이 남는다', async ({ page }) => {
  const loaded: string[] = []
  page.on('request', (r) => /CodeEditor|codemirror/.test(r.url()) && loaded.push(r.url()))
  await openFiles(page, 1440)
  await row(page, 'Cargo.toml').click()
  await expect(page.getByText('[workspace]')).toBeVisible()
  expect(loaded).toEqual([])
  await page.getByRole('button', { name: '고치기', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Cargo.toml 편집기' })).toBeFocused()
  expect(loaded.length).toBeGreaterThan(0)
  await page.keyboard.type('# 쓰던 글 ')
  await page.setViewportSize({ width: 600, height: 844 })
  await page.setViewportSize({ width: 1440, height: 844 })
  await expect(page.getByRole('textbox', { name: 'Cargo.toml 편집기' })).toContainText('# 쓰던 글')
})
