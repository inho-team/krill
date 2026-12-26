import { expect, test } from '@playwright/test'
import { pick } from './pick.js'

const shots = process.env.PITTER_E2E_SHOTS

test('finds an assignee during Hangul composition; Esc and outside clicks close only the list', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '새 티켓' }).first().click()
  const d = page.getByRole('dialog', { name: '새 티켓' })
  const who = d.getByRole('button', { name: /담당$/ })
  const list = page.getByRole('listbox')
  await who.click()
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await who.click()
  await page.mouse.click(5, 400)
  await expect(list).toHaveCount(0)
  await expect(d).toBeVisible()

  await who.click()
  const ime = await page.context().newCDPSession(page)
  for (const text of ['ㅎ', '하', '할', '하리', '하린']) {
    await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await expect(page.getByRole('option', { name: /^하린/ })).toBeVisible()
  }
  await ime.send('Input.insertText', { text: '하린' })
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(d.getByRole('button', { name: /^하린.*담당$/ })).toBeVisible()

  await d.getByLabel('설명').fill('- 첫째')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('둘째')
  await expect(d.getByLabel('설명')).toHaveValue('- 첫째\n- 둘째')
})

test('types or picks an event date and picks its times from the list', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '일정', exact: true }).first().click()
  if (shots) await page.screenshot({ path: shots + '/schedule.png' })
  await page.getByRole('button', { name: '새 일정' }).click()
  const d = page.getByRole('dialog', { name: '새 일정' })
  await d.getByLabel('제목').fill('회의')
  const when = d.locator('.ui-when')
  const [day, start, end] = [when.nth(0), when.nth(1), when.nth(2)]
  await day.getByRole('spinbutton').first().click()
  await page.keyboard.type('20270105')
  await expect(day).toContainText('2027. 01. 05')
  await day.getByRole('button', { name: /달력 열기/ }).click()
  if (shots) await page.screenshot({ path: shots + '/calendar.png' })
  await page.getByRole('button', { name: /1월 7일/ }).click()
  await expect(day).toContainText('2027. 01. 07')
  await pick(start.getByRole('button', { name: /시각 고르기/ }), '10:30')
  // The end time list starts after the start time.
  await end.getByRole('button', { name: /시각 고르기/ }).click()
  await expect(page.getByRole('option').first()).toHaveText('11:00')
  await page.getByRole('option').first().click()
  if (shots) await page.screenshot({ path: shots + '/event.png' })
  await d.getByRole('button', { name: '저장' }).click()
  await expect(page.getByRole('button', { name: /2027-01-07/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '회의' })).toContainText('10:30 – 11:00')
})
