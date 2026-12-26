import { expect, test } from '@playwright/test'
import { DemoScreens } from '@pitter/protocol'
import { readFileSync } from 'node:fs'

// The screens that `pitter capture` takes. Fails when the list and the real UI differ.
const screens = DemoScreens.parse(
  JSON.parse(readFileSync(new URL('../public/demo-screens.json', import.meta.url), 'utf8')),
)
const css = (target: string) => {
  expect(target.startsWith('loc=css:'), target).toBe(true)
  return target.slice('loc=css:'.length)
}

test('screen names are unique and every marked button is listed', async ({ page }) => {
  const ids = screens.map((s) => s.id)
  expect(new Set(ids).size).toBe(ids.length)
  await page.goto('/?mock=1')
  await page.locator('[data-new-tab]').click()
  await expect(page.locator('[data-screen=board]')).toBeVisible()
  const marked = await page
    .locator('[data-screen]')
    .evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.screen))
  expect(marked).toEqual(expect.arrayContaining(['bots', 'phone', 'settings']))
  expect(ids).toEqual(expect.arrayContaining(marked))
})

for (const s of screens)
  for (const lang of ['ko', 'en'])
    test(`opens ${s.id} (${lang})`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.setViewportSize(s.size ?? { width: 1440, height: 900 })
      await page.goto(`/?${new URLSearchParams({ ...s.query, mock: '1', lang })}`)
      for (const step of s.steps) {
        if (step.do !== 'click') throw new Error(`This test does not know the step: ${step.do}`)
        await page.locator(css(step.target)).click()
      }
      await expect(page.locator(css(s.ready))).toBeVisible()
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${s.id}-${lang}.png` })
      expect(errors).toEqual([])
    })

test('applies the skin and theme from the address', async ({ page }) => {
  await page.goto('/?mock=1&skin=navy&theme=light')
  await expect(page.locator('html')).toHaveAttribute('data-skin', 'navy')
  await expect(page.locator('html')).toHaveClass(/light/)
})
