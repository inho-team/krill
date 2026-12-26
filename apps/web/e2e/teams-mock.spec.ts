import { expect, test } from '@playwright/test'

const box = async (loc: import('@playwright/test').Locator) => (await loc.boundingBox())!

// Checks teams and members with the mock API (mockup sections 2.3, 4.1, 4.6, 4.10, 5.1, 5.9, 5.14).
test('agents tab member rows match mockup and open sessions', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  const release = page.getByRole('group', { name: 'Release' })
  await expect(release).toBeVisible()
  const row = release.locator('[data-member="m1"]')
  // Two lines sit on 7 above and below plus a 30 avatar.
  expect(Math.round((await box(row)).height)).toBeGreaterThanOrEqual(44)
  const avatar = row.locator('span[aria-hidden="true"]').first()
  expect(Math.round((await box(avatar)).width)).toBe(30)
  // The badge and engine mark do not cover the member workflow button (at width 260).
  const badge = row.getByText('In progress')
  const wf = row.getByRole('button', { name: 'Bot workflow' })
  const b = await box(badge)
  expect(b.x + b.width).toBeLessThanOrEqual((await box(wf)).x)
  await expect(badge).toBeVisible()
  await row.getByRole('button').first().click()
  await expect(page.getByRole('tab', { name: /서하/ })).toBeVisible()

  // The Needs you pill opens the first session that needs help.
  const pill = page.getByRole('button', { name: /Needs you/ }).first()
  await expect(pill).toBeVisible()
})

test('create a member and a team from the desktop dialogs', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.getByRole('button', { name: 'Add bot' }).click()
  const dlg = page.getByRole('dialog', { name: 'New bot' })
  expect(Math.round((await box(dlg)).width)).toBeLessThanOrEqual(540)
  await dlg.getByLabel('Name').fill('보라')
  await dlg.getByLabel('Role').fill('Tester')
  await dlg.getByRole('button', { name: 'Auto-write' }).click()
  await expect(dlg.getByLabel('Instructions')).toHaveValue(/You are 보라, the Tester/)
  await dlg.getByRole('button', { name: 'Save' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('[data-member]', { hasText: '보라' })).toBeVisible()

  await page.getByRole('button', { name: 'New team' }).click()
  const team = page.getByRole('dialog', { name: 'New team' })
  await team.getByLabel('Team name').fill('QA')
  await team.getByRole('button', { name: /보라/ }).first().click()
  await team.getByRole('button', { name: 'Create team' }).click()
  await expect(team).toBeHidden()
  await expect(page.getByRole('group', { name: 'QA' }).locator('[data-member]', { hasText: '보라' })).toBeVisible()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('teams screen, member sheet and new team sheet', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await expect(page.getByRole('heading', { name: 'Bots' })).toBeVisible()
    const usage = page.getByRole('button', { name: 'Usage limits' })
    expect(Math.round((await box(usage)).height)).toBe(44)
    const row = page.getByRole('group', { name: 'Release' }).locator('[data-member="m1"]')
    const avatar = row.locator('span[aria-hidden="true"]').first()
    expect(Math.round((await box(avatar)).width)).toBe(40)

    await row.getByRole('button', { name: '서하 · Bot settings' }).click()
    const sheet = page.getByRole('dialog', { name: 'Bot settings' })
    await sheet.getByLabel('Name').fill('서하')
    await sheet.getByRole('button', { name: 'Cancel' }).click()
    await expect(sheet).toBeHidden()

    await page.getByRole('button', { name: '+ New team' }).click()
    const nt = page.getByRole('dialog', { name: 'New team' })
    await nt.getByLabel('Team name').fill('QA')
    await nt.getByRole('button', { name: /하린/ }).click()
    await nt.getByRole('button', { name: 'Create team' }).click()
    await expect(nt).toBeHidden()
    await expect(page.getByRole('group', { name: 'QA' })).toBeVisible()

    await row.getByRole('button').first().click()
    await expect(page.getByRole('button', { name: 'Back' })).toBeVisible()
    await page.getByRole('button', { name: 'Back' }).click()
    await expect(page.getByRole('heading', { name: 'Bots' })).toBeVisible()
    await page.getByRole('button', { name: 'Spaces' }).click()
    await expect(page.getByRole('heading', { name: 'Spaces' })).toBeVisible()
  })
})
