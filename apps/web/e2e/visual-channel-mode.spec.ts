import { test, expect } from '@playwright/test'

for (const width of [1240, 1536])
  for (const light of [true, false])
    test(
      'compares names, text and backgrounds of the channel chat and terminal ' +
        width +
        (light ? ' light theme' : ' dark theme'),
      async ({ page }) => {
        await page.setViewportSize({ width, height: 920 })
        await page.goto('/?mock=1&lang=ko&chat=compare')
        await page.locator('[data-kind=worktree] [data-nav]').filter({ hasText: 'docs/release' }).click()
        await page.locator('.ch-feed button').first().click()
        await page.evaluate((mode) => document.documentElement.classList.toggle('light', mode), light)
        const user = page.locator('[data-agent-pane] [data-item=user]').first()
        const by = user.locator('.ch-by')
        const body = user.locator('.ch-by + div')
        await expect(by).toBeVisible()
        await expect(body).toHaveCSS('padding-top', '0px')
        expect((await by.boundingBox())!.x).toBe((await body.boundingBox())!.x)
        expect((await by.boundingBox())!.x - (await user.boundingBox())!.x).toBe(46)
        const log = page.locator('[data-agent-pane] [role=log]')
        if (width === 1240) await expect(log).toHaveCSS('padding-right', '41px')
        const box = page.locator('[data-agent-pane] textarea').first()
        await box.fill('Channel switch draft')
        const primary = await page
          .locator('[data-agent-pane]')
          .first()
          .evaluate((e) => getComputedStyle(e).getPropertyValue('--ch-selected').trim())
        const bg = await page
          .locator('[data-agent-pane]')
          .first()
          .evaluate((e) => getComputedStyle(e).getPropertyValue('--chat-primary').trim())
        expect(bg).toBe(primary)
        await page.locator('.ch-head button[title="터미널"]').click()
        const terminal = page.locator('[data-terminal] .xterm-rows').first()
        await expect(terminal).toBeVisible()
        await page.locator('[data-terminal]:visible textarea').first().focus()
        await page.keyboard.press(
          (await page.evaluate(() => navigator.platform.startsWith('Mac'))) ? 'Meta+f' : 'Control+Shift+f',
        )
        const search = page.locator('[data-terminal-search]')
        await expect(search.getByRole('textbox')).toBeFocused()
        expect(await search.evaluate((el) => getComputedStyle(el).getPropertyValue('--find-panel').trim())).toBe(
          await search.evaluate((el) => getComputedStyle(el).getPropertyValue('--ch-side').trim()),
        )
        await search.getByRole('textbox').fill('user')
        await expect(search.getByRole('status')).toHaveText('1/1')
        await page.keyboard.press('Escape')
        await expect(search).toBeHidden()
        await page.locator('.terminal-switch:visible').first().click()
        const chat = page.locator('.terminal-chat')
        await expect(chat.locator('[data-item=user]').first()).toHaveCSS('padding-left', '0px')
        await expect(chat.locator('[data-item=answer]').first()).toHaveCSS('padding-left', '0px')
        await expect(chat.locator('.ch-by')).toHaveCount(0)
        await chat.locator('textarea').fill('Terminal draft')
      },
    )
