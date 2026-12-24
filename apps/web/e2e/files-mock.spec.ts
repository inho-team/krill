import { expect, test, type Page } from '@playwright/test'

// 가짜 API로 파일 편집(M4)을 확인한다. docs/install/mac-mini.md는 처음 저장할 때 에이전트가 먼저 고친 것처럼 답한다.
const shot = async (page: Page, name: string) => {
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}.png` })
}

async function openFiles(page: Page, width: number, theme = '') {
  await page.setViewportSize({ width, height: 844 })
  await page.goto(`/?mock=1&lang=ko${theme}`)
  if (width < 1100) await page.getByRole('button', { name: '왼쪽 패널 열기' }).click()
  await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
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
    const title = page.getByRole('dialog').getByText('저장하지 않은 글이 있어요', { exact: true })
    expect(await title.evaluate((el) => getComputedStyle(el).color)).toBe(
      await page
        .getByRole('tab', { selected: true })
        .first()
        .evaluate((el) => getComputedStyle(el).color),
    )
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

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
/** 창이 화면 안에 있고 옆으로 넘치지 않는다. */
const fits = async (page: Page, width: number) => {
  const dialog = page.getByRole('dialog').last()
  const b = (await dialog.boundingBox())!
  expect(b.x).toBeGreaterThanOrEqual(0)
  expect(b.x + b.width).toBeLessThanOrEqual(width)
  expect(b.y + b.height).toBeLessThanOrEqual(844)
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
}

for (const width of [820, 1440])
  test(`이름과 내용으로 찾아 그 줄로 간다 (${width}px)`, async ({ page }) => {
    await openFiles(page, width)
    await page.keyboard.press(`${MOD}+p`)
    const field = page.getByRole('combobox')
    await expect(field).toBeFocused()
    await field.fill('md')
    await expect(page.getByRole('option')).toHaveCount(2)
    await fits(page, width)
    await shot(page, `m4-find-name-${width}`)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('tab', { name: /mac-mini\.md/ })).toBeVisible()

    await page.keyboard.press(`${MOD}+Shift+f`)
    await expect(field).toBeFocused()
    await field.fill('members')
    await expect(page.getByRole('option', { name: 'Cargo.toml:2' })).toBeVisible()
    await fits(page, width)
    await shot(page, `m4-find-text-${width}`)
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-line="2"]')).toBeVisible()
    await shot(page, `m4-find-line-${width}`)
    // 고치는 중에 다시 찾으면 편집기가 그 줄로 간다.
    await page.getByRole('button', { name: '고치기', exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Cargo.toml 편집기' })).toBeFocused()
    await page.keyboard.press(`${MOD}+Shift+f`)
    await expect(field).toHaveValue('members')
    await page.getByRole('option', { name: 'Cargo.toml:2' }).click()
    await expect(page.locator('.cm-activeLine')).toHaveText(/^members/)
  })

for (const width of [820, 1440])
  test(`파일을 만들고, 옮기고, 지운다 (${width}px)`, async ({ page }) => {
    const files = async () => {
      if (width < 1100 && !(await row(page, 'docs').isVisible()))
        await page.getByRole('button', { name: '오른쪽 패널 열기' }).click()
    }
    await openFiles(page, width)
    await row(page, 'docs').click({ button: 'right' })
    const menu = (await page.getByRole('menu').boundingBox())!
    expect(Math.floor(menu.x + menu.width)).toBeLessThanOrEqual(width - 8)
    await shot(page, `m4-file-menu-${width}`)
    await page.getByRole('menuitem', { name: '여기에 새 파일…' }).click()
    const path = page.getByRole('dialog').getByRole('textbox')
    await expect(path).toHaveValue('docs/')
    await page.keyboard.type('guide/start.md')
    await fits(page, width)
    await shot(page, `m4-file-new-${width}`)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: 'start.md 편집기' })).toBeFocused()

    await files()
    await expect(row(page, 'docs/guide/start.md')).toBeVisible()
    await row(page, 'docs/guide').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '이름 바꾸기…' }).click()
    await page.keyboard.type('manual')
    await expect(path).toHaveValue('docs/manual')
    await page.keyboard.press('Enter')
    await expect(row(page, 'docs/manual')).toBeVisible()
    await expect(row(page, 'docs/guide')).toHaveCount(0)
    await expect(page.locator('[data-file-view="docs/manual/start.md"]')).toHaveCount(1)

    await row(page, 'docs/manual').hover()
    await page.getByRole('button', { name: 'manual 메뉴' }).click()
    await page.getByRole('menuitem', { name: '지우기…' }).click()
    const remove = page.getByRole('dialog').getByRole('button', { name: '지우기', exact: true })
    await expect(remove).toBeDisabled()
    await page.keyboard.type('manual')
    await fits(page, width)
    await shot(page, `m4-file-delete-${width}`)
    await remove.click()
    await expect(row(page, 'docs/manual')).toHaveCount(0)
    await expect(page.getByRole('tab', { name: /start\.md/ })).toHaveCount(0)
  })

test('편집기 설정을 바꿔도 작성한 글을 유지하고 자동 저장이 충돌을 덮어쓰지 않는다', async ({ page }) => {
  await openFiles(page, 1440)
  for (const path of ['docs', 'docs/install', 'docs/install/mac-mini.md']) await row(page, path).click()
  await page.getByRole('button', { name: '고치기', exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'mac-mini.md 편집기' })
  await expect(editor).toBeFocused()
  await page.keyboard.type('draft')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.getByRole('button', { name: '편집기', exact: true }).click()
  await dialog.getByLabel('글자 크기', { exact: true }).selectOption('18')
  await dialog.getByLabel('긴 줄 자동 줄바꿈').check()
  await expect(editor).toHaveClass(/cm-lineWrapping/)
  await expect(page.locator('.cm-editor').first()).toHaveCSS('font-size', '18px')
  await expect(editor).toContainText('draft')
  await dialog.getByLabel('편집 중 자동 저장').check()
  await dialog.getByLabel('마지막 입력 후 저장까지의 시간').selectOption('500')
  await dialog.screenshot({ path: 'test-results/settings-editor.png' })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alert').filter({ hasText: '다른 곳에서 이 파일을 고쳤어요' })).toBeVisible()
  await expect(editor).toContainText('draft')
})

test('좁은 패널에서 깊은 폴더와 긴 한글 이름을 키보드로 다루고, 열린 파일로 돌아간다', async ({ page }) => {
  await openFiles(page, 1440)
  const right = page.locator('aside[data-region=right]')
  const grip = (await page.getByRole('separator', { name: '오른쪽 패널 폭 조절' }).boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, 400)
  await page.mouse.down()
  await page.mouse.move(1400, 400, { steps: 5 })
  await page.mouse.up()
  expect((await right.boundingBox())!.width).toBeLessThanOrEqual(300)

  // 깊은 곳에 긴 이름으로 만든다. 만든 줄이 트리에 보인다.
  const name = '여러 기기에서 함께 확인한 릴리스 준비 결과와 남은 일 정리.md'
  const path = `docs/가/나/다/라/마/${name}`
  await right.getByRole('button', { name: '새 파일' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill(path)
  await page.keyboard.press('Enter')
  const made = row(page, path)
  await expect(made).toBeVisible()
  await expect(made).toHaveAttribute('aria-selected', 'true')
  const panel = (await right.boundingBox())!
  const ext = (await made.getByText('.md', { exact: true }).boundingBox())!
  expect(ext.x + ext.width).toBeLessThanOrEqual(panel.x + panel.width)
  expect((await made.boundingBox())!.x).toBeGreaterThanOrEqual(panel.x)
  await shot(page, 'm4-tree-narrow')

  // 접은 뒤에도 열린 파일 위치로 갈 수 있다.
  await right.getByRole('button', { name: '모두 접기' }).click()
  await expect(made).toHaveCount(0)
  await right.getByRole('button', { name: '파일 작업 더보기' }).click()
  await page.getByRole('menuitem', { name: '열린 파일 위치로 가기' }).click()
  await expect(made).toBeVisible()

  // 키보드로 연 메뉴는 초점을 받고, 닫으면 줄로 돌아온다.
  await row(page, 'docs').focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: '여기에 새 파일…' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: '이름 바꾸기…' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(row(page, 'docs')).toBeFocused()

  // 무시 항목은 처음에 보이고, 끄면 감춘다.
  await expect(row(page, 'target').getByRole('img', { name: 'Git이 무시하는 항목' })).toBeVisible()
  await right.getByRole('button', { name: '파일 작업 더보기' }).click()
  await page.getByRole('menuitem', { name: '✓ Git이 무시하는 항목 표시' }).click()
  await expect(row(page, 'target')).toHaveCount(0)
  await expect(row(page, 'Cargo.toml')).toBeVisible()
})

test('저장할 때 추가한 마지막 줄이 열린 편집기에도 보인다', async ({ page }) => {
  await openFiles(page, 1440)
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.getByRole('button', { name: '편집기', exact: true }).click()
  await dialog.getByLabel('줄바꿈 방식').selectOption('crlf')
  await dialog.getByLabel('저장할 때 파일 끝에 줄바꿈 추가').check()
  await page.keyboard.press('Escape')
  await row(page, 'Cargo.toml').click()
  await page.getByRole('button', { name: '고치기', exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'Cargo.toml 편집기' })
  await expect(editor).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('one')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(editor.locator('.cm-line')).toHaveCount(2)
  await expect(editor.locator('.cm-line').last()).toHaveText('')
  await expect(editor.locator('.cm-line').first()).toHaveText('one')
})

test('미리보기 탭을 재사용하고 고정하거나 설정을 끄면 열린 파일을 유지한다', async ({ page }) => {
  await openFiles(page, 1440)
  const file = row(page, 'Cargo.toml')
  const cargo = page.getByRole('tab', { name: 'Cargo.toml' })
  await file.click()
  await expect(cargo).toHaveAttribute('data-preview', 'true')
  for (const path of ['docs', 'docs/install', 'docs/install/mac-mini.md']) await row(page, path).click()
  await expect(cargo).toHaveCount(0)
  const mac = page.getByRole('tab', { name: 'mac-mini.md' })
  await mac.dblclick()
  await expect(mac).not.toHaveAttribute('data-preview', 'true')
  await file.click()
  await expect(mac).toBeVisible()
  const dialog = page.getByRole('dialog', { name: '설정' })
  async function toggle() {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await dialog.getByRole('button', { name: '편집기', exact: true }).click()
    await dialog.getByLabel('미리보기 탭 사용').click()
    await page.keyboard.press('Escape')
  }
  await toggle()
  await expect(cargo).not.toHaveAttribute('data-preview', 'true')
  await row(page, 'docs/release').click()
  await row(page, 'docs/release/0.3.1.md').click()
  await expect(cargo).toBeVisible()
  await toggle()
  await expect(cargo).toHaveAttribute('data-preview', 'true')
  await cargo.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '미리보기 탭 고정' }).click()
  await expect(cargo).not.toHaveAttribute('data-preview', 'true')
})
test('미니맵은 편집 중인 문서를 따라가고 마우스와 키보드로 이동한다', async ({ page }) => {
  await openFiles(page, 1440)
  await row(page, 'Cargo.toml').click()
  await page.getByRole('button', { name: '고치기', exact: true }).click()
  const editor = page.getByRole('textbox', { name: 'Cargo.toml 편집기' })
  await expect(editor).toBeFocused()
  await expect(page.getByRole('tab', { name: 'Cargo.toml' })).not.toHaveAttribute('data-preview', 'true')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(Array.from({ length: 500 }, (_, i) => 'field_' + i + ' = ' + i).join('\n'))
  const map = page.getByRole('slider', { name: '코드 미니맵에서 이동할 줄' })
  await expect(map).toHaveCount(0)
  const dialog = page.getByRole('dialog', { name: '설정' })
  async function toggle() {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await dialog.getByRole('button', { name: '편집기', exact: true }).click()
    await dialog.getByLabel('코드 미니맵 표시').click()
    await page.keyboard.press('Escape')
  }
  await toggle()
  await expect(map).toHaveAttribute('aria-valuemax', '500')
  expect((await page.locator('.editor-minimap canvas').boundingBox())?.height).toBe((await map.boundingBox())?.height)
  await map.click()
  await expect(map).toHaveAttribute('aria-valuenow', /^25[01]$/)
  await expect(editor).toContainText('field_250')
  await page.screenshot({ path: 'test-results/settings-ko-minimap.png' })
  await map.press('Home')
  await expect(editor).toContainText('field_0')
  await map.press('End')
  await expect(editor).toContainText('field_499')
  await toggle()
  await expect(map).toHaveCount(0)
  await expect(editor).toContainText('field_499')
})
