import { expect, test } from '@playwright/test'

for (const width of [820, 1440])
  test(`linked AI cards have matching heights and bar positions (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/?mock=1&lang=ko')
    await page.getByRole('button', { name: /^Claude Code · / }).click()
    await page.setViewportSize({ width, height: 1000 })
    if (process.env.PITTER_E2E_SHOTS) {
      await expect(page.locator('.usage-card')).toHaveCount(8)
      await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/usage-${width}.png` })
    }
    const cards = page.locator('.usage-card')
    await expect(cards).toHaveCount(8)
    const at = await cards.evaluateAll((list) =>
      list.map((c) => {
        const box = c.getBoundingClientRect()
        const bars = [...c.querySelectorAll('.usage-slots > *')].map((b) => b.getBoundingClientRect())
        const label = (i: number) => c.querySelectorAll('.usage-slots > *')[i]!.textContent!
        return {
          height: Math.round(box.height),
          left: Math.round(bars[0]!.x - box.x),
          top: Math.round(bars[0]!.y - box.y),
          first: label(0),
          second: label(1),
        }
      }),
    )
    // Heights stay equal even when a narrow pane stacks the two limits.
    await page.addStyleTag({ content: '.usage-card { width: 300px }' })
    const narrow = await cards.evaluateAll((list) => list.map((c) => Math.round(c.getBoundingClientRect().height)))
    expect(new Set(narrow).size).toBe(1)
    expect(narrow[0]).toBeGreaterThan(at[0]!.height)

    for (const c of at) expect(c).toMatchObject({ height: at[0]!.height, left: at[0]!.left, top: at[0]!.top })
    expect(at.slice(0, 5).map((c) => c.first.slice(0, 5))).toEqual(Array(5).fill('주간 한도'))
    expect(at.slice(0, 4).map((c) => c.second.slice(0, 6))).toEqual(Array(4).fill('5시간 한도'))
    // A plan without a 5-hour limit, and an engine that could not be read.
    expect(at[4]!.second).toBe('')
    expect(at[5]!.first).toBe('사용량 정보 없음')
  })

test('picks a device and period in usage and cost, and manages records per provider', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  await d.locator('nav').getByRole('button', { name: '사용량과 비용', exact: true }).click()
  const provider = d.getByLabel('AI 공급자')
  const days = d.locator('.history-bars span')
  await expect(days).toHaveCount(30)
  await expect(d.getByText(/일부 모델이나 공급자/)).toBeVisible()
  await d.getByLabel('조회 기간').selectOption('7d')
  await expect(days).toHaveCount(7)
  await provider.selectOption('claude')
  const total = d.locator('[data-setting=historyTokens] dd').first()
  const before = await total.innerText()
  await d.getByLabel('집계 범위').selectOption('all')
  await expect(total).not.toHaveText(before)
  await expect(d.getByText('캐시 재사용률')).toBeVisible()
  await d.getByLabel('세부 내역').selectOption('recent')
  const table = d.locator('.history-table')
  await expect(table.locator(':scope > div')).toHaveCount(7)
  await expect(table).toContainText('Claude Sonnet')
  await table.scrollIntoViewIfNeeded()
  await d.screenshot({ path: 'test-results/settings-ko-historyDetail.png' })
  await d.getByLabel('세부 내역').selectOption('projects')
  await expect(table).toContainText('Demo')
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        write: async (items: ClipboardItem[]) => {
          const blob = await items[0]!.getType('image/png')
          document.body.dataset.png = String(blob.size)
        },
      },
    }),
  )
  await d.getByRole('button', { name: '공유 카드 미리보기' }).click()
  await d.getByRole('button', { name: '이미지 복사', exact: true }).click()
  await expect(d.getByText('이미지를 복사했습니다.')).toBeVisible()
  expect(await page.evaluate(() => Number(document.body.dataset.png))).toBeGreaterThan(1000)
  await d.locator('.history-preview').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await d.screenshot({ path: 'test-results/settings-ko-historyCard.png' })
  await provider.selectOption('muse')
  const track = d.getByRole('checkbox', { name: 'Muse 사용량 기록' })
  await expect(track).not.toBeChecked()
  page.once('dialog', (dialog) => dialog.dismiss())
  await track.click()
  await expect(track).not.toBeChecked()
  page.once('dialog', (dialog) => dialog.accept())
  await track.check()
  await expect(d.getByText('Muse는 비용 정보를 제공하지 않습니다.')).toBeVisible()
  await expect(d.locator('[data-setting=historyTokens]')).not.toContainText('$0.00')
  await d.getByText('기록 다시 집계', { exact: true }).click()
  await d.getByLabel('조회 기간').selectOption('90d')
  await expect(days).toHaveCount(90)
  await d.getByRole('combobox', { name: '대상 기기', exact: true }).selectOption('mini')
  await expect(track).not.toBeChecked()
  await d.getByRole('combobox', { name: '대상 기기', exact: true }).selectOption('mac')
  await expect(track).toBeChecked()
  page.once('dialog', (dialog) => dialog.accept())
  await track.uncheck()
  await expect(track).not.toBeChecked()
})
