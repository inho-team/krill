import { expect, test } from '@playwright/test'
import { DemoScreens } from '@pitter/protocol'
import { readFileSync } from 'node:fs'

// `pitter capture`가 찍는 화면. 목록과 실제 화면이 어긋나면 여기서 멈춘다.
const screens = DemoScreens.parse(
  JSON.parse(readFileSync(new URL('../public/demo-screens.json', import.meta.url), 'utf8')),
)
const css = (target: string) => {
  expect(target.startsWith('loc=css:'), target).toBe(true)
  return target.slice('loc=css:'.length)
}

test('화면의 이름은 겹치지 않고, 왼쪽 단추는 모두 목록에 있다', async ({ page }) => {
  const ids = screens.map((s) => s.id)
  expect(new Set(ids).size).toBe(ids.length)
  await page.goto('/?mock=1')
  await expect(page.locator('[data-screen=settings]')).toBeVisible()
  const rail = await page
    .locator('[data-screen]')
    .evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.screen))
  expect(ids).toEqual(expect.arrayContaining(rail))
})

for (const s of screens)
  for (const lang of ['ko', 'en'])
    test(`${s.id} 화면이 열린다 (${lang})`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.setViewportSize(s.size ?? { width: 1440, height: 900 })
      await page.goto(`/?${new URLSearchParams({ ...s.query, mock: '1', lang })}`)
      for (const step of s.steps) {
        if (step.do !== 'click') throw new Error(`이 시험이 모르는 동작: ${step.do}`)
        await page.locator(css(step.target)).click()
      }
      await expect(page.locator(css(s.ready))).toBeVisible()
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${s.id}-${lang}.png` })
      expect(errors).toEqual([])
    })

test('주소로 고른 스킨과 테마가 걸린다', async ({ page }) => {
  await page.goto('/?mock=1&skin=navy&theme=light')
  await expect(page.locator('html')).toHaveAttribute('data-skin', 'navy')
  await expect(page.locator('html')).toHaveClass(/light/)
})
