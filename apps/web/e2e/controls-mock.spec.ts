import { expect, test, type Page } from '@playwright/test'

/** Focuses every visible control and returns the ones whose focus style breaks their shape. */
const misfits = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('[role=dialog]') ?? document.body
    const lines = (e: Element) => {
      const s = getComputedStyle(e)
      return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0
    }
    const bad: string[] = []
    for (const e of root.querySelectorAll<HTMLElement>('input, textarea, select, button')) {
      if (e.getBoundingClientRect().width < 4) continue
      const radius = getComputedStyle(e).borderRadius
      e.focus({ preventScroll: true })
      if (document.activeElement !== e) continue
      const name = `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent}`.slice(0, 60)
      const s = getComputedStyle(e)
      if (s.borderRadius !== radius) bad.push('corner changes: ' + name)
      if (lines(e) && e.parentElement && lines(e.parentElement)) bad.push('two rings: ' + name)
      const bare = parseFloat(s.borderTopWidth) === 0 && s.backgroundColor === 'rgba(0, 0, 0, 0)'
      if (e.matches('input:not([type=checkbox], [type=radio], [type=range]), textarea') && bare && lines(e))
        bad.push('ring inside a box: ' + name)
      if (e.tagName === 'SELECT' && s.appearance !== 'none') bad.push('browser select: ' + name)
    }
    return bad
  })

test('a clicked search box fills in and draws no line', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const search = page.getByRole('searchbox', { name: 'Search channels, sessions and people' })
  const box = search.locator('..')
  const before = await box.evaluate((e) => getComputedStyle(e).backgroundColor)
  await search.click()
  await expect(search).toBeFocused()
  for (const part of [search, box]) await expect(part).toHaveCSS('outline-style', 'none')
  await expect(box).not.toHaveCSS('background-color', before)
})

test('focus keeps the shape of every control on the home screen and in settings', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await expect(page.locator('.ch-top')).toBeVisible()
  await page.keyboard.press('Shift')
  expect(await misfits(page)).toEqual([])
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  for (const name of ['Terminal', 'Quick commands', 'Editor', 'Chat']) {
    await page.locator('.settings-links').getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('dialog').locator('select, input').nth(1)).toBeVisible()
    await page.keyboard.press('Shift')
    expect(await misfits(page), name).toEqual([])
  }
})
