import { expect, test, type Page } from '@playwright/test'
import { expectValue, inList, pickValue, select } from './pick.js'

const open = async (page: Page, lang: 'en' | 'ko', section: string) => {
  await page.goto(`/?mock=1&lang=${lang}`)
  await page.getByRole('button', { name: lang === 'ko' ? '설정' : 'Settings', exact: true }).click()
  const d = page.getByRole('dialog', { name: lang === 'ko' ? '설정' : 'Settings' })
  await d.locator('nav').getByRole('button', { name: section, exact: true }).click()
  return d
}

test('picks a setting with the keyboard only, and Esc closes the list before the window', async ({ page }) => {
  const d = await open(page, 'en', 'Terminal')
  const theme = select(d, 'Base terminal theme')
  const before = await theme.getAttribute('data-value')
  await theme.focus()
  await page.keyboard.press('Enter')
  const list = page.locator('.ui-pop')
  await expect(list.getByRole('searchbox')).toBeFocused()
  await page.keyboard.type('tango light')
  await expect(list.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Escape')
  if (await list.count()) await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(d).toBeVisible()
  await expect(theme).toBeFocused()
  await expectValue(theme, before!)

  await page.keyboard.press('Enter')
  await page.keyboard.type('tango light')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(list).toHaveCount(0)
  await expect(theme).toHaveText('Builtin Tango Light')
  await expect(theme).toBeFocused()

  // Short lists have no search box. Arrow keys move through them and Tab leaves the field.
  const line = select(d, 'Line height')
  await line.focus()
  await page.keyboard.press('ArrowDown')
  await expect(list.getByRole('option').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(line).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(line).not.toBeFocused()
  await expect(d.locator(':focus')).toBeVisible()
})

test('finds a Korean option by its initial consonants', async ({ page }) => {
  const d = await open(page, 'ko', '음성 받아쓰기')
  const language = select(d, '문장 정리 언어')
  await language.click()
  await page.keyboard.type('ㅎㄱㅇ')
  await expect(page.locator('.ui-pop').getByRole('option')).toHaveText(['한국어'])
  await page.locator('.ui-pop').getByRole('option').click()
  await expect(language).toHaveText('한국어')
})

test('keeps lists inside a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 560 })
  for (const [lang, section, name] of [
    ['en', 'Terminal', 'Base terminal theme'],
    ['ko', '음성 받아쓰기', '문장 정리 언어'],
  ] as const) {
    const d = await open(page, lang, section)
    const field = select(d, name)
    await field.scrollIntoViewIfNeeded()
    await inList(field, async () => {
      const list = page.locator('.ui-pop')
      await expect(list).toBeInViewport({ ratio: 1 })
      expect((await list.boundingBox())!.width).toBeGreaterThanOrEqual(200)
    })
  }
})

test('a disabled select does not open', async ({ page }) => {
  const d = await open(page, 'en', 'Terminal')
  const field = select(d, 'Line height')
  // The panels disable whole fieldsets while they save.
  await field.evaluate((el) => {
    const set = document.createElement('fieldset')
    set.disabled = true
    el.replaceWith(set)
    set.append(el)
  })
  await field.click({ force: true })
  await page.waitForTimeout(200)
  await expect(page.locator('.ui-pop')).toHaveCount(0)
})

test('keeps the mobile preference touch target and list within the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.locator('.mobile-prefs[data-page="editor"]')
  await panel.locator('summary').click()
  const field = panel.locator('.ui-pick:enabled').first()
  await expect(field).toBeVisible()
  expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(38)
  await inList(field, async () => {
    await expect(page.locator('.ui-pop')).toBeInViewport({ ratio: 1 })
  })
})

test('updates the selected language and search feedback without reopening settings', async ({ page }) => {
  const d = await open(page, 'en', 'General')
  await pickValue(select(d, 'Language'), 'ko')
  const ko = page.getByRole('dialog', { name: '설정' })
  await expect(select(ko, '언어')).toHaveText('한국어')
  await ko.locator('nav').getByRole('button', { name: '음성 받아쓰기', exact: true }).click()
  await select(ko, '문장 정리 언어').click()
  const list = page.locator('.ui-pop')
  await list.getByRole('searchbox', { name: '검색' }).fill('no-such-language')
  await expect(list).toContainText('검색 결과가 없어요.')
})
