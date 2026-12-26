import type { Locator } from '@playwright/test'

/** Opens a select and picks an option. The list is portaled to the body. */
export async function pick(field: Locator, option: string | RegExp) {
  await field.click()
  await field.page().locator('.ui-pop').getByRole('option', { name: option }).click()
}
