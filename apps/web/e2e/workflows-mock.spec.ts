import { expect, test } from '@playwright/test'

const box = async (loc: import('@playwright/test').Locator) => (await loc.boundingBox())!

// Checks the workflow editor (mockup section 4.11) and the mobile step list (section 5.15) with the mock API.
test('team workflow editor: sizes, drag a node in, connect it and save', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.getByRole('button', { name: 'Release workflow' }).click()
  const dlg = page.getByRole('dialog', { name: 'Release pipeline' })
  await expect(dlg.locator('[data-node]')).toHaveCount(8)
  expect(Math.round((await box(dlg.getByRole('navigation', { name: 'Nodes' }))).width)).toBe(210)
  const n1 = await box(dlg.locator('[data-node="n1"]'))
  expect([Math.round(n1.width), Math.round(n1.height)]).toEqual([200, 64])
  await expect(dlg.getByRole('region', { name: 'Recent runs' })).toContainText('#12')

  const save = dlg.getByRole('button', { name: 'Save' })
  await expect(save).toBeDisabled()
  await dlg.getByRole('button', { name: 'Add Wait' }).dragTo(dlg.locator('[data-node="n8"]').locator('..'), {
    targetPosition: { x: 960, y: 420 },
    force: true,
  })
  await expect(dlg.locator('[data-node]')).toHaveCount(9)
  const added = dlg.locator('[data-node="s9"]')
  await expect(added).toContainText('Wait')
  await dlg.locator('[data-node="n8"] [data-port="out"]').dragTo(added)
  await added.getByRole('button', { name: 'Wait' }).click()
  const props = dlg.getByRole('complementary', { name: 'Properties' })
  await expect(props.getByLabel('Seconds')).toHaveValue('60')
  await dlg.getByRole('button', { name: 'Notify phone' }).click()
  await expect(dlg.getByRole('complementary', { name: 'Properties' })).toContainText('→ Wait')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(save).toBeDisabled()
  await dlg.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Release workflow' }).click()
  await expect(page.getByRole('dialog', { name: 'Release pipeline' }).locator('[data-node]')).toHaveCount(9)
})

test('mobile workflow shows steps in order and takes a human decision', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('group', { name: 'Release' }).getByRole('button', { name: 'Workflow' }).click()
  const dlg = page.getByRole('dialog', { name: 'Release pipeline' })
  await expect(dlg.getByRole('listitem')).toHaveCount(8)
  await expect(dlg.getByText('Release workflow · On')).toBeVisible()
  await dlg.getByRole('button', { name: 'Approve' }).click()
  await expect(dlg.getByRole('button', { name: 'Approve' })).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Back' }).click()
  await expect(dlg).toBeHidden()
})
