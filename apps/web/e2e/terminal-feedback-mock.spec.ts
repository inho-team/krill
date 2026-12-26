import { expect, test } from '@playwright/test'

test('폰 크기 복원 단추가 좁은 칸에서도 음성 입력과 빠른 명령에 가리지 않는다', async ({ page }) => {
  // 같은 터미널에 폰이 먼저 붙은 상태를 가짜 API의 terminal.fit 응답으로 만든다.
  await page.route('**/src/api/mock.ts', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        import { createMockClient as create } from '/src/api/mock.ts?original'
        export function createMockClient(...args) {
          const client = create(...args)
          const send = client.send
          client.send = m => send(m.type === 'terminal.attach' ? { ...m, phone: true, cols: 42, rows: 36 } : m)
          return client
        }
      `,
    }),
  )
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const pane = page.locator('[data-pane]').first()
  const banner = pane.locator('[data-phone-fit]')
  await expect(banner).toContainText('Phone size 42×36')
  const restore = banner.getByRole('button', { name: 'Restore' })
  for (const width of [640, 240]) {
    await pane.evaluate((el, w) => (el.style.width = w + 'px'), width)
    await pane.hover()
    const tools = pane.locator('.quick-trigger')
    await expect(tools).toHaveCount(2)
    await expect(tools.last()).toHaveCSS('pointer-events', 'auto')
    await restore.hover()
    expect(await banner.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(
      await restore.evaluate((button) => {
        const rect = button.getBoundingClientRect()
        for (let i = 0; i < 100; i++) {
          const x = rect.left + (((i % 10) + 0.5) * rect.width) / 10
          const y = rect.top + ((Math.floor(i / 10) + 0.5) * rect.height) / 10
          if (document.elementFromPoint(x, y) !== button) return false
        }
        return true
      }),
    ).toBe(true)
  }
  await restore.click()
  await expect(banner).toHaveCount(0)
})

test('동작 줄이기를 켜면 패널 경계와 터미널, 설정의 강조가 즉시 바뀐다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const grip = page.locator('.panel-grip').first()
  const duration = () => grip.evaluate((el) => getComputedStyle(el, '::after').transitionDuration)
  await expect.poll(duration).toBe('0.15s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await grip.hover()
  await expect.poll(duration).toBe('0s')
  expect(await grip.evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  await expect(page.locator('[data-terminal]').first()).toHaveCSS('transition-duration', '0s')
  await expect(page.locator('.quick-trigger').first()).toHaveCSS('transition-duration', '0s')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.settings-search input')).toBeFocused()
  const current = page.locator('.settings-links button[aria-current]').first()
  await expect(current).toHaveCSS('transition-duration', '0s')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(current).toHaveCSS('transition-duration', '0.12s')
  await page.getByRole('button', { name: 'Desktop and updates' }).click()
  await page.getByLabel('Reduce visual effects').check()
  await expect(page.locator('html')).toHaveClass(/reduce-effects/)
  expect(parseFloat(await duration())).toBeLessThan(0.001)
})
