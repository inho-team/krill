import { test, expect, type Page } from '@playwright/test'

async function open(page: Page) {
  await page.setViewportSize({ width: 1100, height: 920 })
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.locator('nav').getByRole('button', { name: '플러그인', exact: true }).click()
  return dialog
}
const entry = (id: string, category: string) => ({
  id,
  description: 'Sample ' + id,
  categories: [category],
  source: { kind: 'git', url: 'https://github.com/demo/example.git', ref: 'main' },
})
const base = { name: 'Demo', owner: 'demo' }
test('reads the catalog only on request, keeps filters and source, and reviews permissions', async ({ page }) => {
  const requests: string[] = []
  await page.route('https://raw.githubusercontent.com/**', (route) => {
    const url = route.request().url()
    requests.push(url)
    if (url.endsWith('/orca-catalog.json')) return route.fulfill({ status: 404 })
    return route.fulfill({
      json: {
        ...base,
        plugins: [
          entry('demo.markdown', 'editor'),
          entry('demo.preview', 'editor'),
          entry('demo.light', 'themes'),
          entry('demo.hidden', 'skills'),
        ],
      },
    })
  })
  const d = await open(page)
  await d.getByText('카탈로그 둘러보기', { exact: true }).click()
  const panel = d.locator('.plugin-browse')
  await panel.getByRole('button', { name: '기기 카탈로그 새로고침' }).click()
  await d.getByRole('button', { name: '적용', exact: true }).click()
  await d.getByText('카탈로그 둘러보기', { exact: true }).click()
  await expect(panel.getByText(/기기에서 마지막으로 받은 시각/)).toBeVisible()
  expect(requests).toEqual([])
  await panel.getByRole('button', { name: 'GitHub에서 목록 불러오기' }).click()
  await expect(panel.getByText('플러그인 3개')).toBeVisible()
  expect(requests).toEqual(
    ['orca-catalog.json', 'orca-marketplace.json'].map(
      (f) => 'https://raw.githubusercontent.com/example/catalog/main/' + f,
    ),
  )
  await expect(panel.getByText('설치됨', { exact: true })).toBeVisible()
  await panel.getByLabel('플러그인 분류').selectOption('editor')
  await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await d.screenshot({ path: 'test-results/settings-ko-pluginBrowse.png' })
  await panel.getByRole('searchbox').fill('preview')
  await expect(panel.locator('.plugin-entry')).toHaveCount(1)
  await panel.getByRole('button', { name: 'demo.preview 설치 정보 확인' }).click()
  await expect(d.getByLabel('플러그인 ID', { exact: true })).toHaveValue('demo.preview')
  await expect(d.getByRole('combobox', { name: '카탈로그', exact: true })).toHaveValue('official')
  await d.getByRole('button', { name: '플러그인 설치', exact: true }).click()
  await d.getByRole('button', { name: '적용', exact: true }).click()
  await expect(d.getByText('commands · Preview')).toBeVisible()
  await d.getByRole('button', { name: '취소', exact: true }).click()
  await expect(d.getByText('demo.preview · 실행 중')).toHaveCount(0)
})
test('tells release information in catalog JSON from corrupted entries, and makes no outside request from a local file', async ({
  page,
}) => {
  let calls = 0
  await page.route('https://raw.githubusercontent.com/**', (r) => {
    calls++
    return r.abort()
  })
  const d = await open(page)
  await d.getByText('카탈로그 둘러보기', { exact: true }).click()
  const panel = d.locator('.plugin-browse')
  const load = (contents: unknown) =>
    panel.locator('input[type=file]').setInputFiles({
      name: 'orca-catalog.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(contents)),
    })
  await load({ ...base, catalogVersion: 3, plugins: [] })
  await expect(panel.getByRole('alert')).toBeVisible()
  const plugin = {
    ...entry('demo.palette', 'themes'),
    releases: [
      {
        version: '1.2.3',
        minimumOrca: '1.0.0',
        commit: 'a'.repeat(40),
        contentHash: 'b'.repeat(64),
        execution: 'data',
        name: 'Palette',
      },
    ],
  }
  await load({ ...base, catalogVersion: 2, plugins: [plugin, null, plugin] })
  await expect(panel.getByText('플러그인 1개')).toBeVisible()
  await expect(panel.locator('.plugin-entry')).toContainText('1.2.3 · Orca ≥ 1.0.0')
  expect(calls).toBe(0)
})
test('reviews the branch and tag when adding a plugin catalog', async ({ page }) => {
  const d = await open(page)
  const click = (name: string) => d.getByRole('button', { name, exact: true }).click()
  await click('카탈로그 추가')
  await d.getByLabel('Git 저장소', { exact: true }).fill('demo/repo')
  const ref = d.getByLabel('카탈로그 브랜치 또는 태그 (선택)')
  await ref.fill('../wrong')
  await click('카탈로그 추가')
  await expect(d.getByRole('alert')).toBeVisible()
  await ref.fill('release/stable')
  await click('카탈로그 추가')
  await click('적용')
  await expect(d.getByText('Git · release/stable')).toBeVisible()
  await click('권한을 확인하고 승인')
  await expect(d.getByText('demo/repo · release/stable')).toBeVisible()
})

test('compares file extensions only on a device that loaded official recommendations, with hiding and install review', async ({
  page,
}) => {
  const calls: string[] = []
  const release = (id: string, editor: boolean) => ({
    ...entry(id, 'editor'),
    releases: [
      {
        version: '1.0.0',
        minimumOrca: '1.0.0',
        commit: 'a'.repeat(40),
        contentHash: 'b'.repeat(64),
        execution: 'data',
        name: id,
        fileTypes: ['md'],
        editorFileTypes: editor ? ['md'] : [],
      },
    ],
  })
  await page.route('https://raw.githubusercontent.com/**', (r) => {
    calls.push(r.request().url())
    return r.fulfill({
      json: {
        ...base,
        catalogVersion: 2,
        plugins: [release('demo.blocked', true), release('demo.markdown', false), release('demo.viewer', true)],
      },
    })
  })
  await page.route('https://orca.dev/plugins/kill-list.json', (r) => {
    calls.push(r.request().url())
    return r.fulfill({
      json: {
        version: 1,
        generatedAt: '2026-01-01T00:00:00Z',
        plugins: [{ pluginKey: 'demo.blocked', reason: 'test' }],
      },
    })
  })
  const d = await open(page)
  const settings = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await d.locator('nav').getByRole('button', { name: '플러그인', exact: true }).click()
  }
  const load = d.getByRole('button', { name: '공식 추천 목록 불러오기' })
  await expect(load).toBeVisible()
  expect(calls).toEqual([])
  await load.click()
  await expect(d.getByText('이 창에서 플러그인 2개를 확인했습니다.')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 920 })
  await page.getByRole('button', { name: 'docs/release-0.3.1-result' }).click()
  await page.getByRole('tab', { name: '파일' }).click()
  for (const path of ['docs', 'docs/install', 'docs/install/mac-mini.md'])
    await page.locator('[data-file-row="' + path + '"]').click()
  const offer = page.getByText(/Orca에서 .md 파일을 열려면 demo.viewer/)
  await expect(offer).toBeVisible()
  await page.getByRole('button', { name: '설치 정보 확인', exact: true }).click()
  await expect(d.getByLabel('플러그인 ID', { exact: true })).toHaveValue('demo.viewer')
  await expect(d.getByRole('combobox', { name: '카탈로그', exact: true })).toHaveValue('official')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '.md 추천 숨기기' }).click()
  await expect(offer).toHaveCount(0)
  await settings()
  await d.screenshot({ path: 'test-results/settings-ko-pluginSuggestions.png' })
  await d.getByRole('button', { name: '.md 추천 복원' }).click()
  await page.keyboard.press('Escape')
  await expect(offer).toBeVisible()
  await page.getByRole('button', { name: '지금은 건너뛰기' }).click()
  await expect(offer).toHaveCount(0)
  await settings()
  const enabled = d.getByRole('checkbox', { name: '파일 형식에 맞는 Orca 플러그인 추천' })
  await enabled.uncheck()
  await expect(load).toHaveCount(0)
  await page.reload()
  await settings()
  await expect(enabled).not.toBeChecked()
  await enabled.check()
  await expect(load).toBeVisible()
  await expect(d.getByText('이 창에서 플러그인 2개를 확인했습니다.')).toHaveCount(0)
  expect(calls.sort()).toEqual([
    'https://orca.dev/plugins/kill-list.json',
    'https://raw.githubusercontent.com/example/catalog/main/orca-catalog.json',
  ])
})
