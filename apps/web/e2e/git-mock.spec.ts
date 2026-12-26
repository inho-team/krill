import { expectValue, inList, pickValue, select } from './pick.js'
import { expect, test } from '@playwright/test'

// 가짜 API로 Git 패널 수치를 시안 4.4절과 맞춘다.
test('git panel matches mockup sizes', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
  const tab = page.getByRole('tab', { name: /^Git/ })
  await expect(tab).toContainText('2 · ↑1')
  await tab.click()
  const panel = page.locator('[data-panel="git"]')
  await expect(panel.getByText('2 changes · 2 staged')).toBeVisible()
  const branch = (await panel.getByRole('button', { name: /Check out branch/ }).boundingBox())!
  expect(branch.height).toBe(32)
  const rows = panel.locator('[data-commit]')
  await expect(rows).toHaveCount(10)
  expect((await rows.first().boundingBox())!.height).toBe(50)
  await expect(panel.locator('[data-ref="head"]')).toHaveText('HEAD → release-0.3.1-result')
  await expect(panel.locator('[data-ref="unpushed"]')).toHaveText('Not pushed')
  await expect(panel.locator('[data-ref="tag"]')).toHaveText('⌂ v0.3.1')
  const mono = await panel
    .locator('[data-commit]')
    .first()
    .locator('.mono')
    .first()
    .evaluate((e) => getComputedStyle(e).fontFamily)
  expect(mono).toContain('JetBrains Mono')
})

test('phone changes screen opens from spaces', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /^Git ·/ }).click()
  await page.getByRole('button', { name: 'MacBook / docs/release-0.3.1-result' }).click()
  await expect(page.getByRole('heading', { name: 'Changes', exact: true, level: 1 })).toBeVisible()
  await expect(page.getByText('+88')).toBeVisible()
  expect((await page.locator('[data-commit]').first().boundingBox())!.height).toBe(50)
})

for (const width of [390, 820, 1440])
  test(`branch compare and diff fit ${width}px`, async ({ page }) => {
    const shot = async (name: string) => {
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}-${width}.png` })
    }
    const phone = width === 390
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/?mock=1&lang=en')
    if (phone) {
      await page.getByRole('button', { name: 'Spaces' }).click()
      await page.getByRole('button', { name: /^Git ·/ }).click()
      await page.getByRole('button', { name: 'MacBook / docs/release-0.3.1-result' }).click()
    } else {
      if (width === 820) await page.getByRole('button', { name: 'Open left panel' }).click()
      await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
      if (width === 820) {
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: 'Open right panel' }).click()
      }
      await page.getByRole('tab', { name: /^Git/ }).click()
    }
    await page.getByRole('button', { name: /^Discard changes in .*mac-mini/ }).click()
    await expect(page.getByRole('button', { name: 'Discard 1' })).toBeEnabled()
    await shot('discard')
    await page.getByRole('button', { name: 'Cancel' }).click()
    const tab = page.getByRole('tab', { name: 'Whole branch' })
    if (phone) expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await tab.click()
    await expect(page.getByText('3 files committed since main')).toBeVisible()
    await shot('compare')
    await page.getByRole('button', { name: /0\.3\.1\.md/ }).click()
    await expect(page.locator('[data-diff="+"]').first()).toBeVisible()
    await expect(page.locator('[data-diff="+"]')).toHaveCount(2)
    // 긴 줄은 비교 안에서만 옆으로 밀린다.
    const view = (await page.locator('[data-file-view]').boundingBox())!
    const region = (await page.locator('[data-file-view]').locator('..').boundingBox())!
    expect(view.width).toBeLessThanOrEqual(region.width)
    // 서랍이 닫히는 움직임이 끝날 때까지 기다린다.
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await shot('diff')
    await page.locator('[data-fold]').first().click()
    await expect(page.getByText('step 1:')).toBeVisible()

    // 메모를 달고 에이전트에게 보낸다. 줄을 옆으로 밀어도 메모 칸은 화면 안에 있다.
    await page.getByRole('button', { name: 'Add a note on line 47' }).click()
    await page.getByRole('textbox', { name: /Note on line 47/ }).fill('Say which channel to use.')
    await page
      .locator('[data-file-view] .mono')
      .last()
      .evaluate((e) => e.closest('.mono')!.scrollTo(400, e.scrollTop))
    await shot('note-edit')
    await page.getByRole('button', { name: 'Add note' }).click()
    const card = page.locator('[data-note]')
    await expect(card).toContainText('Say which channel')
    const box = (await card.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    await shot('note')
    await page.getByRole('button', { name: 'Send to agent' }).first().click()
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue(/0\.3\.1\.md line 47/)
    await shot('note-send')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Sent' })).toBeVisible()
    await page.getByRole('button', { name: 'Close', exact: true }).last().click()
    await expect(page.locator('[data-notes-bar]').first()).toContainText('Notes sent: 1')
  })

for (const width of [390, 820, 1440])
  test(`pull request and checks fit ${width}px`, async ({ page }) => {
    const phone = width === 390
    const bar = page.locator('[data-review-bar]').first()
    const shot = async (name: string) => {
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/pr-${name}-${width}.png` })
    }
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/?mock=1&lang=en')
    if (phone) {
      await page.getByRole('button', { name: 'Spaces' }).click()
      await page.getByRole('button', { name: /^Git ·/ }).click()
      await page.getByRole('button', { name: 'MacBook / docs/release-0.3.1-result' }).click()
    } else {
      if (width === 820) await page.getByRole('button', { name: 'Open left panel' }).click()
      await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
      if (width === 820) {
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: 'Open right panel' }).click()
      }
      await page.getByRole('tab', { name: /^Git/ }).click()
    }
    // 커밋하지 않은 변경이 있으면 커밋 칸으로 간다.
    await bar.getByRole('button', { name: 'Commit first' }).click()
    const message = page.locator(phone ? '#mobile-commit-message' : '#git-commit-message')
    await expect(message).toBeFocused()
    if (phone) {
      expect((await message.boundingBox())!.height).toBe(44)
      // iOS는 16px보다 작은 칸에 초점이 가면 화면을 확대한다.
      expect(await message.evaluate((e) => getComputedStyle(e).fontSize)).toBe('16px')
    }
    await bar.scrollIntoViewIfNeeded()
    await shot('dirty')
    await message.fill('docs: release notes')
    await page.getByRole('button', { name: 'Commit', exact: true }).click()

    await bar.getByRole('button', { name: 'Push and create PR' }).click()
    await expect(page.getByText('example/pitter')).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('docs: release notes')
    await shot('create')
    await page.getByRole('button', { name: 'Push and create PR' }).last().click()
    await expect(bar.getByRole('link', { name: /#42/ })).toBeVisible()

    await bar.getByRole('button', { name: /Checks failed: 1 of 2/ }).click()
    await bar.getByRole('button', { name: /^✕? ?windows/ }).click()
    await expect(bar.locator('pre')).toContainText('received 0.3.0')
    const box = (await bar.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    if (phone)
      for (const b of await bar.getByRole('button').all())
        expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await bar.getByRole('button', { name: 'Hand to agent' }).scrollIntoViewIfNeeded()
    await shot('checks')
    await bar.getByRole('button', { name: 'Hand to agent' }).click()
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue(/for reference only/)
    await shot('hand')
    await page.getByRole('button', { name: 'Cancel' }).last().click()
    await bar.getByRole('button', { name: 'Rerun failed checks' }).click()
    await expect(bar.getByRole('button', { name: /Checks running: 1 of 2/ })).toBeVisible()
  })

for (const width of [600, 820, 1440])
  test(`충돌로 멈춘 cherry-pick을 풀고 이어 한다 (${width}px)`, async ({ page }) => {
    const shot = async (name: string) => {
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}-${width}.png` })
    }
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/?mock=1&lang=ko')
    /** 파일을 연 뒤 Git 화면으로 돌아온다. */
    const git = async (first = false) => {
      if (width === 600) {
        if (!first) await page.getByRole('button', { name: '뒤로' }).click()
        if (first) await page.getByRole('button', { name: '스페이스' }).click()
        await page.getByRole('button', { name: /^Git ·/ }).click()
        if (first) await page.getByRole('button', { name: 'MacBook / docs/release-0.3.1-result' }).click()
        await page.getByRole('button', { name: '모든 Git 기능' }).click()
        return
      }
      if (width === 820) {
        if (first) await page.getByRole('button', { name: '왼쪽 패널 열기' }).click()
        else await page.getByRole('button', { name: '오른쪽 패널 열기' }).click()
      }
      if (!first) return
      await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
      if (width === 820) {
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: '오른쪽 패널 열기' }).click()
      }
      await page.getByRole('tab', { name: /^Git/ }).click()
    }
    await git(true)
    await page.locator('[data-commit]').nth(3).click()
    await page.getByRole('button', { name: 'Cherry-pick' }).click()
    const bar = page.getByRole('region', { name: 'cherry-pick하다가 충돌로 멈췄어요' })
    await expect(bar.getByText('풀 파일이 2개 남았어요.')).toBeVisible()
    await bar.scrollIntoViewIfNeeded()
    const one = bar.locator('[data-conflict="Cargo.toml"]')
    await one.getByRole('button', { name: '해결함', exact: true }).click()
    await expect(one.getByText(/충돌 표시\(<<<<<<<\)가 남아/)).toBeVisible()
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await shot('m4-conflict')

    await one.getByRole('button', { name: '파일 열기' }).click()
    const editor = page.getByRole('textbox', { name: 'Cargo.toml 편집기' })
    await expect(editor).toBeFocused()
    await expect(page.locator('.cm-activeLine')).toHaveText('<<<<<<< HEAD')
    await shot('m4-conflict-file')
    await editor.fill('[workspace]\nmembers = ["crates/*", "packages/*"]\n')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(page.getByText('Cargo.toml · 고치는 중')).toBeVisible()

    await git()
    await one.getByRole('button', { name: '해결함', exact: true }).click()
    await expect(one).toHaveCount(0)
    await expect(bar.getByRole('button', { name: '이어 하기' })).toBeDisabled()
    await bar.getByRole('button', { name: '그만두기' }).click()
    await shot('m4-conflict-abort')
    await page.getByRole('dialog').last().getByRole('button', { name: '취소' }).click()
    await bar.getByRole('button', { name: '파일 남기기' }).click()
    await expect(bar.getByText('남은 충돌이 없어요. 이어 하면 커밋해요.')).toBeVisible()
    await shot('m4-conflict-clear')
    await bar.getByRole('button', { name: '이어 하기' }).click()
    await expect(bar).toHaveCount(0)
    await expect(page.getByText('✓ 이어서 끝냈어요')).toBeVisible()
  })

test('좌우 비교는 변경 전후의 줄을 분리하고 양쪽에 메모를 남긴다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
  await page.getByRole('tab', { name: /^Git/ }).click()
  await page.getByRole('tab', { name: 'Whole branch' }).click()
  await page.getByRole('button', { name: /0\.3\.1\.md/ }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'Git & review', exact: true }).click()
  await pickValue(select(dialog, 'Diff layout'), 'side-by-side')
  await dialog.getByLabel('Wrap long diff lines').check()
  await page.keyboard.press('Escape')
  const left = page.locator('.diff-pair > [data-diff="-"]').first()
  const right = page.locator('.diff-pair > [data-diff="+"]').first()
  await expect(left).toBeVisible()
  const box = (await left.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual((await right.boundingBox())!.x + 1)
  for (const [line, side] of [
    [left, 'Original'],
    [right, 'Modified'],
  ] as const) {
    await line.getByRole('button', { name: new RegExp(side) }).click()
    await page
      .getByRole('textbox', { name: side === 'Original' ? 'Note on old line 21' : 'Note on line 21' })
      .fill(side)
    await page.getByRole('button', { name: 'Add note', exact: true }).click()
    await expect(page.locator('[data-note]').filter({ hasText: side })).toHaveCount(1)
  }
})

test('커밋 메시지 초안을 검토한 후 직접 적용해야 기존 제목과 설명이 바뀐다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
  await page.getByRole('tab', { name: /^Git/ }).click()
  const panel = page.locator('[data-panel="git"]')
  const title = panel.getByLabel('Commit message')
  const body = panel.getByPlaceholder('Description (optional)')
  await title.fill('old title')
  await body.fill('old body')
  await panel.getByRole('button', { name: 'AI draft' }).click()
  await expect(panel).toContainText('Send staged changes')
  await panel.getByRole('button', { name: 'Generate draft' }).click()
  await expect(panel.getByText('docs: update release notes', { exact: true })).toBeVisible()
  await expect(title).toHaveValue('old title')
  await expect(body).toHaveValue('old body')
  await panel.getByRole('button', { name: 'Replace title and description' }).click()
  await expect(title).toHaveValue('docs: update release notes')
  await expect(body).toHaveValue('Document the release and Mac mini setup.')
  await expect(panel.getByText('2 changes · 2 staged')).toBeVisible()
})

test('Git 변경 그룹과 폴더 트리, 무시 파일 및 업스트림 비교를 바로 적용한다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 920 })
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
  await page.getByRole('tab', { name: '파일' }).click()
  const ignored = page.locator('[data-file-row="target"]')
  await expect(ignored).toBeVisible()
  const d = page.getByRole('dialog', { name: '설정' })
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await d.getByRole('button', { name: 'Git 및 리뷰', exact: true }).click()
  }
  await open()
  await d.getByLabel('Git이 무시하는 파일 표시').uncheck()
  const order = select(d, '변경 그룹 순서')
  const view = select(d, '변경 파일 표시 방식')
  await expectValue(order, 'changes-first')
  await expectValue(view, 'list')
  await pickValue(view, 'tree')
  await d.getByLabel('브랜치의 업스트림과 비교').check()
  await d.screenshot({ path: 'test-results/settings-ko-gitListing.png' })
  await page.keyboard.press('Escape')
  await expect(ignored).toHaveCount(0)
  await page.getByRole('tab', { name: /^Git/ }).click()
  const panel = page.locator('[data-panel="git"]')
  const file = 'docs/release/0.3.1.md'
  const folder = panel.locator('[data-change-dir="docs/release"]')
  await folder.click()
  await expect(panel.getByRole('checkbox', { name: file })).toHaveCount(0)
  await folder.click()
  await panel.getByRole('checkbox', { name: file }).uncheck()
  const areas = panel.locator('[data-area]')
  await expect(areas.first()).toHaveAttribute('data-area', 'unstaged')
  await open()
  await pickValue(order, 'staged-first')
  await page.keyboard.press('Escape')
  await expect(areas.first()).toHaveAttribute('data-area', 'staged')
  await panel.getByRole('tab', { name: '브랜치 전체' }).click()
  const base = panel.getByRole('combobox', { name: '기준', exact: true })
  await expect(base).toHaveValue('origin/release-0.3.1-result')
  await base.selectOption('main')
  await expect(panel).toContainText('main 이후')
  await base.selectOption('')
  await expect(base).toHaveValue('origin/release-0.3.1-result')
  const note = panel.getByRole('button', { name: /notes\.ts$/ })
  await expect(note).toHaveText('notes.ts')
  await note.scrollIntoViewIfNeeded()
  await panel.locator('[data-branch-compare]').screenshot({ path: 'test-results/settings-ko-gitTree.png' })
  await panel.getByRole('button', { name: file, exact: true }).click()
  await expect(page.locator('[data-diff="+"]').first()).toBeVisible()
})

test('Git 변경 그룹의 폴더를 모바일 화면에서도 접고 펼친다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 920 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Settings' })
  await d.getByRole('button', { name: /Git .*review/i }).click()
  await pickValue(select(d, 'Changed file view'), 'tree')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('[data-bottom-tabs]')).toBeVisible()
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /^Git ·/ }).click()
  await page.getByRole('button', { name: 'MacBook / docs/release-0.3.1-result' }).click()
  const folder = page.locator('[data-change-dir="docs"]')
  await expect(folder).toBeVisible()
  expect((await folder.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const row = page.getByRole('button', { name: 'docs/release/0.3.1.md', exact: true })
  await expect(row).toBeVisible()
  await folder.click()
  await expect(row).toHaveCount(0)
  await folder.click()
  await row.click()
  await expect(page.locator('[data-diff="+"]').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

for (const branch of [false, true])
  test(`Git 비교 인코딩 변경을 열린 ${branch ? '브랜치' : '작업'} 파일에 반영한다`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 920 })
    await page.goto('/?mock=1&lang=ko&legacyDiff')
    await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
    await page.getByRole('tab', { name: /^Git/ }).click()
    const panel = page.locator('[data-panel="git"]')
    if (branch) await panel.getByRole('tab', { name: '브랜치 전체' }).click()
    await panel.getByRole('button', { name: 'docs/release/0.3.1.md', exact: true }).click()
    const line = page.locator('[data-diff="+"]').first()
    await expect(line).toContainText('한글')
    const d = page.getByRole('dialog', { name: '설정' })
    await page.getByRole('button', { name: '설정', exact: true }).click()
    const search = d.getByRole('searchbox')
    await search.fill('EUC-KR')
    await search.press('Enter')
    const encoding = select(d, '비교할 파일의 인코딩')
    await inList(encoding, async (options) => expect(options).toHaveCount(48))
    await expectValue(encoding, 'utf8')
    await d.getByLabel('파일 인코딩 자동 감지').uncheck()
    await expect(line).toContainText('�')
    await pickValue(encoding, 'euckr')
    await expect(line).toContainText('한글')
    await encoding.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    if (branch) await d.screenshot({ path: 'test-results/settings-ko-diffEncoding.png' })
  })
