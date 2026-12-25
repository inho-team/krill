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
test('카탈로그를 요청한 뒤에만 읽고 필터와 출처를 유지해 권한을 검토한다', async ({ page }) => {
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
test('카탈로그 JSON의 출시 정보와 손상된 항목을 구분하고 로컬 파일에서 외부로 요청하지 않는다', async ({ page }) => {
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
test('플러그인 카탈로그를 추가할 때 브랜치와 태그를 검토한다', async ({ page }) => {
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
