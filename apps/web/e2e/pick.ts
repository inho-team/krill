import { expect, type Locator, type Page } from '@playwright/test'

/** Opens a select and picks an option. The list can be portaled outside the field. */
export async function pick(field: Locator, option: string | RegExp) {
  await field.click()
  await field.page().locator('.ui-pop').getByRole('option', { name: option }).click()
}

/** The select with exactly this name. Its role is button, and its accessible name starts with the current value. */
export const select = (at: Page | Locator, name: string) => at.locator(`.ui-pick[aria-label=${JSON.stringify(name)}]`)

/** Picks by value or position instead of by text. */
export async function pickValue(field: Locator, option: string | { index: number }) {
  await field.click()
  const list = field.page().locator('.ui-pop')
  await (
    typeof option === 'string'
      ? list.locator(`[data-key=${JSON.stringify('v:' + option)}]`)
      : list.getByRole('option').nth(option.index)
  ).click()
  await expect(list).toHaveCount(0)
}

/** Checks the picked value. */
export const expectValue = (field: Locator, value: string) => expect(field).toHaveAttribute('data-value', value)

/** Opens the list, checks its options and closes it without picking. */
export async function inList(field: Locator, check: (options: Locator) => Promise<void>) {
  await field.click()
  const list = field.page().locator('.ui-pop')
  await check(list.getByRole('option'))
  await field.page().keyboard.press('Escape')
  await expect(list).toHaveCount(0)
}
