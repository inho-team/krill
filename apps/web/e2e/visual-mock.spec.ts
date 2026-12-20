import { expect, test, type Page } from '@playwright/test'

// 그림이 20개 든 대화(가짜 API). 바닥 고정, 읽던 자리, 동시에 떠 있는 틀의 수를 본다.
async function open(page: Page) {
  await page.goto('/?mock=1&lang=ko&chat=visuals')
  await page.getByRole('tab', { name: /^에이전트/ }).click()
  await page.locator('[data-member="m1"] button').first().click()
  await expect(page.locator('iframe').last()).toBeVisible()
}
const gap = (page: Page) =>
  page.getByRole('log').evaluate((el) => {
    const s = el.parentElement!
    return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight)
  })
/** 마지막 그림이 내용에 맞는 높이가 될 때까지 기다린다. */
const grown = (page: Page) =>
  expect
    .poll(() =>
      page
        .locator('iframe')
        .last()
        .evaluate((f) => (f as HTMLElement).offsetHeight),
    )
    .toBeGreaterThan(170)

test('그림이 다 떠도 바닥에 있다', async ({ page }) => {
  await open(page)
  await grown(page)
  await page.waitForTimeout(500)
  expect(await gap(page)).toBeLessThanOrEqual(1)
})

test('훑는 동안 틀은 8개를 넘지 않고 화면이 멈추지 않는다', async ({ page }) => {
  await open(page)
  await grown(page)
  const r = await page.getByRole('log').evaluate(async (el) => {
    const s = el.parentElement!
    let most = 0
    let worst = 0
    let last = performance.now()
    const step = async (dir: number) => {
      for (let i = 0; i < 400; i++) {
        s.scrollTop += dir * 60
        await new Promise(requestAnimationFrame)
        const now = performance.now()
        worst = Math.max(worst, now - last)
        last = now
        most = Math.max(most, document.querySelectorAll('iframe').length)
        if (dir < 0 ? s.scrollTop <= 0 : s.scrollTop >= s.scrollHeight - s.clientHeight - 1) break
      }
    }
    await step(-1)
    await step(1)
    return { most, worst: Math.round(worst) }
  })
  console.log(JSON.stringify(r))
  expect(r.most).toBeLessThanOrEqual(8)
  expect(r.worst).toBeLessThan(200)
})

test('위쪽 그림이 늦게 떠도 읽던 줄이 움직이지 않는다', async ({ page }) => {
  await open(page)
  await grown(page)
  // 위로 조금씩 올라가며, 멈출 때마다 보이는 글 한 줄의 자리를 잰다.
  const moved = await page.getByRole('log').evaluate(async (el) => {
    const s = el.parentElement!
    let worst = 0
    for (let i = 0; i < 6; i++) {
      s.scrollTop -= 700
      await new Promise(requestAnimationFrame)
      const line = [...el.querySelectorAll('.md p')].find((p) => p.getBoundingClientRect().top > 250)!
      const before = line.getBoundingClientRect().top
      await new Promise((r) => setTimeout(r, 500))
      worst = Math.max(worst, Math.abs(line.getBoundingClientRect().top - before))
    }
    return worst
  })
  expect(moved).toBeLessThanOrEqual(2)
})
