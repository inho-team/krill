import { expect, test, type Page } from '@playwright/test'

// A chat with 20 visuals (mock API). Checks sticking to the bottom, the reading position and the number of live frames.
async function open(page: Page) {
  await page.goto('/?mock=1&lang=ko&chat=visuals')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
  await expect(page.locator('iframe').last()).toBeVisible()
}
const gap = (page: Page) =>
  page.getByRole('log').evaluate((el) => {
    const s = el.parentElement!
    return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight)
  })
/** Waits until the last visual takes the height of its content. */
const grown = (page: Page) =>
  expect
    .poll(() =>
      page
        .locator('iframe')
        .last()
        .evaluate((f) => (f as HTMLElement).offsetHeight),
    )
    .toBeGreaterThan(170)

test('stays at the bottom after every visual loads', async ({ page }) => {
  await open(page)
  await grown(page)
  await page.waitForTimeout(500)
  expect(await gap(page)).toBeLessThanOrEqual(1)
})

test('scrolling through keeps at most 8 frames and does not freeze the screen', async ({ page }) => {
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

test('the line being read does not move when a visual above loads late', async ({ page }) => {
  await open(page)
  await grown(page)
  // Scrolls up little by little and measures the position of one visible text line at each stop.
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

test('the line being read below does not move when a visual cut off at the top loads late', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { pitterMockDelay: 700 }))
  await open(page)
  await grown(page)
  const r = await page.getByRole('log').evaluate(async (el) => {
    const s = el.parentElement!
    const top = s.getBoundingClientRect().top
    const fig = el.querySelectorAll('figure')[8]!
    // Leaves the top 60px of a visual that has not loaded yet off screen.
    s.scrollTop += fig.getBoundingClientRect().top - top + 60
    await new Promise(requestAnimationFrame)
    const line = [...el.querySelectorAll('.md p')].find((p) => p.getBoundingClientRect().top > top)!
    const before = { line: line.getBoundingClientRect().top, fig: fig.getBoundingClientRect().height }
    await new Promise((done) => setTimeout(done, 2000))
    return {
      moved: Math.abs(line.getBoundingClientRect().top - before.line),
      grew: fig.getBoundingClientRect().height - before.fig,
    }
  })
  expect(r.grew).toBeGreaterThan(20)
  expect(r.moved).toBeLessThanOrEqual(2)
})
