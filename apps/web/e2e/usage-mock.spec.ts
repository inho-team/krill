import { expect, test } from '@playwright/test'

for (const width of [820, 1440])
  test(`연결된 AI 카드의 높이와 막대 자리가 맞는다 (${width}px)`, async ({ page }) => {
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
    // 칸이 좁아 두 한도를 위아래로 놓아도 높이는 서로 같다.
    await page.addStyleTag({ content: '.usage-card { width: 300px }' })
    const narrow = await cards.evaluateAll((list) => list.map((c) => Math.round(c.getBoundingClientRect().height)))
    expect(new Set(narrow).size).toBe(1)
    expect(narrow[0]).toBeGreaterThan(at[0]!.height)

    for (const c of at) expect(c).toMatchObject({ height: at[0]!.height, left: at[0]!.left, top: at[0]!.top })
    expect(at.slice(0, 5).map((c) => c.first.slice(0, 5))).toEqual(Array(5).fill('주간 한도'))
    expect(at.slice(0, 4).map((c) => c.second.slice(0, 6))).toEqual(Array(4).fill('5시간 한도'))
    // 5시간 한도가 없는 요금제와, 읽지 못한 엔진.
    expect(at[4]!.second).toBe('')
    expect(at[5]!.first).toBe('사용량 정보 없음')
  })
