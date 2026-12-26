import { expect, type Page } from '@playwright/test'

/**
 * The app opens the first channel in a tab once the channel list arrives. Waits for that tab and closes it, for tests
 * that count tabs or pick them by position. Call it right after loading, before opening anything else: a tab opened
 * before the list arrives keeps the channel tab from appearing, which would make the starting state depend on timing.
 */
export async function closeChannelTab(page: Page) {
  const channel = page.locator('[data-tab]').filter({ hasText: '#' })
  await expect(channel).toHaveCount(1)
  // Send the event directly so that neither the pointer nor the focus moves.
  await channel.locator('.tab-close').dispatchEvent('click')
  await expect(page.locator('[data-tab]')).toHaveCount(0)
}
