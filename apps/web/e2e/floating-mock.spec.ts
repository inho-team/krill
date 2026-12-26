import { test, expect } from '@playwright/test'
test('saves where the floating workspace starts and where its button is, and reuses tabs', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const trigger = page.getByRole('button', { name: 'Floating workspace', exact: true })
  await expect(trigger).toHaveCount(0)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'Floating workspace', exact: true }).click()
  await dialog.getByLabel('Enable floating workspace').check()
  const start = dialog.getByLabel('Starting workspace')
  await start.selectOption({ index: 1 })
  const selected = await start.locator('option:checked').innerText()
  await dialog.getByLabel('Button position').selectOption('status-bar')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await page.reload()
  await expect(page.locator('footer').getByRole('button', { name: 'Floating workspace' })).toBeVisible()
  await trigger.click()
  const panel = page.locator('.float-panel')
  await expect(panel.locator('.xterm-rows').first()).toBeVisible()
  await expect(panel.locator('option:checked')).toContainText(selected)
  const first = await panel.locator('select').inputValue()
  const count = await panel.locator('option').count()
  await panel.getByRole('button', { name: 'Add floating terminal' }).click()
  await expect(panel.locator('option')).toHaveCount(count + 1)
  await expect(panel.locator('select')).not.toHaveValue(first)
  const second = await panel.locator('select').inputValue()
  await panel.getByLabel('Hide floating panel').click()
  await expect(panel).toHaveCount(0)
  await trigger.click()
  await expect(panel.locator('select')).toHaveValue(second)
  await panel.getByLabel('Dock terminal').click()
  await expect(panel).toHaveCount(0)
  await expect(page.locator('.xterm-rows:visible').first()).toBeVisible()
})
test('reviews and resets a proxy change on the local desktop', async ({ page }) => {
  await page.addInitScript(() => {
    const defaults = { electronHttp1CompatibilityMode: false, httpProxyUrl: '', httpProxyBypassRules: '' }
    const network = {
      get: async () => ({ settings: defaults, restart: false }),
      save: async (settings: typeof defaults) => ({ settings, restart: !!settings.httpProxyUrl }),
    }
    Object.assign(window, { pitter: { network, sessionToken: '', platform: 'darwin', appVersion: 'test' } })
  })
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.getByRole('button', { name: '고급 설정', exact: true }).click()
  await dialog.screenshot({ path: 'test-results/settings-ko-advanced.png' })
  await dialog.getByLabel('HTTP/1.1 호환 모드').check()
  await dialog.getByLabel('프록시 주소').fill('http://proxy.example:8080')
  await dialog.getByLabel('프록시 예외 호스트').fill('*.example.org')
  const save = dialog.getByRole('button', { name: '저장', exact: true })
  page.once('dialog', (d) => d.dismiss())
  await save.click()
  await expect(save).toBeEnabled()
  page.once('dialog', (d) => d.accept())
  await save.click()
  await expect(dialog.getByRole('status')).toContainText('다시 열면')
  await dialog.locator('.prefs-title button').first().click()
  await save.click()
  await expect(dialog.getByLabel('프록시 주소')).toHaveValue('')
  await expect(dialog.getByRole('status')).toHaveCount(0)
})

test('the diagnostics file contains only the reviewed totals, and the notification preview disappears on leaving the screen', async ({
  page,
}) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'Privacy and diagnostics' }).click()
  await dialog.getByRole('button', { name: 'Create diagnostic file' }).click()
  const preview = await dialog.locator('pre').innerText()
  expect(Object.keys(JSON.parse(preview))).toEqual(['format', 'pitter', 'connections', 'daemons', 'unverified'])
  expect(preview).not.toMatch(/MacBook|Mac mini|hostId|token|@|\//)
  const pending = page.waitForEvent('download')
  await dialog.getByRole('link', { name: 'Save JSON file' }).click()
  const file = await pending
  expect(file.suggestedFilename()).toBe('pitter-diagnostics.json')
  const { readFile } = await import('node:fs/promises')
  expect(await readFile(await file.path(), 'utf8')).toEqual(preview)
  await dialog.getByRole('button', { name: 'Discard preview' }).click()
  await expect(dialog.locator('pre')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Dev tools', exact: true }).click()
  await dialog.getByRole('button', { name: 'Action buttons' }).click()
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(dialog.getByRole('status')).toHaveText('Apply')
  await dialog.getByRole('button', { name: 'Workspace deletion failure' }).click()
  await expect(dialog.getByRole('alert')).toContainText('pending changes')
  await dialog.getByRole('button', { name: 'General', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('changes sleep prevention and the update policy in desktop settings and checks them in the status bar', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let options = {
      showMenuBarIcon: true,
      automaticUpdateMode: 'notify',
      updateDelayDays: 0,
      minimizeToTrayOnClose: true,
    }
    let power = { mode: 'on', screen: false, active: true }
    const desktopOptions = {
      get: async () => ({ options, canCheck: true, update: { version: '9.0.0', ready: false } }),
      onUpdate: () => () => {},
      patch: async (p: Partial<typeof options>) => {
        options = { ...options, ...p }
        return { options, canCheck: true }
      },
      check: async () => {
        document.body.dataset.updateCheck = 'yes'
        return true
      },
    }
    Object.assign(window, {
      pitter: {
        desktopOptions,
        platform: 'darwin',
        appVersion: '0.4.1',
        sessionToken: '',
        caffeinate: {
          get: async () => power,
          set: async (p: typeof power) => (power = { ...p, active: p.mode === 'on' }),
        },
      },
    })
  })
  await page.setViewportSize({ width: 1460, height: 950 })
  await page.goto('/?mock=1&lang=ko')
  const d = page.getByRole('dialog', { name: '설정' })
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await d.getByRole('button', { name: '데스크톱과 업데이트' }).click()
  }
  // The status bar shows a new version even with OS notifications off.
  const news = page.getByRole('button', { name: '새 버전이 있어요: Pitter 9.0.0' })
  await news.click()
  await expect(page.locator('body')).toHaveAttribute('data-update-check', 'yes')
  await page.evaluate(() => delete document.body.dataset.updateCheck)
  await page.locator('footer').screenshot({ path: 'test-results/app-update-1460.png' })
  await page.setViewportSize({ width: 900, height: 950 })
  await expect(news).toBeInViewport({ ratio: 1 })
  await page.locator('footer').screenshot({ path: 'test-results/app-update-900.png' })
  await page.setViewportSize({ width: 1460, height: 950 })
  await open()
  await d.getByLabel('제목 표시줄에 앱 이름 표시').uncheck()
  await expect(page.locator('[data-app-name]')).toHaveCount(0)
  await d.getByLabel('시각 효과 줄이기').check()
  await expect(page.locator('html')).toHaveClass(/reduce-effects/)
  await d.getByLabel('메뉴 막대에 아이콘 표시', { exact: true }).uncheck()
  await d.getByLabel('컴퓨터 절전 방지', { exact: true }).selectOption('agents')
  await d.getByLabel('화면도 켜 두기', { exact: true }).check()
  await expect(page.getByRole('button', { name: '절전 방지 · 에이전트 작업 중' })).toHaveAttribute('data-on', 'false')
  const mode = d.getByLabel('Pitter 업데이트', { exact: true })
  const delay = d.getByLabel('출시 후 대기 기간', { exact: true })
  await mode.selectOption('off')
  await expect(delay).toBeDisabled()
  await mode.selectOption('auto')
  await delay.selectOption('7')
  await d.getByLabel('에이전트 CLI 업데이트 확인', { exact: true }).uncheck()
  await d.getByRole('button', { name: '지금 업데이트 확인' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-update-check', 'yes')
  await d.screenshot({ path: 'test-results/settings-ko-desktop.png' })
  await page.keyboard.press('Escape')
  await open()
  await expect(mode).toHaveValue('auto')
  await expect(delay).toHaveValue('7')
  await expect(d.getByLabel('메뉴 막대에 아이콘 표시', { exact: true })).not.toBeChecked()
  await d.getByLabel('컴퓨터 절전 방지', { exact: true }).selectOption('off')
  await expect(d.getByLabel('화면도 켜 두기', { exact: true })).toBeDisabled()
})

test('changes the order and visibility of the new tab menu from settings and tabs, and restores defaults', async ({
  page,
}) => {
  await page.goto('/?mock=1&lang=ko')
  await page.locator('[data-terminal-id="t1"]').click()
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  const search = d.getByRole('searchbox').first()
  await search.fill('새 탭 메뉴')
  await search.press('Enter')
  const editor = d.locator('[data-setting=newTabMenuLayout]')
  await expect(editor.getByLabel('터미널', { exact: true })).toBeDisabled()
  await editor.getByRole('button', { name: '브라우저 위로 이동' }).click()
  await expect(editor.locator('li').first()).toContainText('브라우저')
  await editor.getByLabel('로그', { exact: true }).uncheck()
  await d.screenshot({ path: 'test-results/settings-ko-newTabMenu.png' })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '새 탭', exact: true }).click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem').first()).toContainText('브라우저')
  await expect(menu.getByRole('menuitem', { name: '로그' })).toHaveCount(0)
  const edit = menu.getByRole('button', { name: '새 탭 메뉴 편집' })
  await edit.click()
  await menu.getByRole('button', { name: '기본값 복원' }).click()
  await edit.click()
  await expect(menu.getByRole('menuitem').first()).toContainText('터미널')
  await expect(menu.getByRole('menuitem', { name: '로그' })).toBeVisible()
})
test('the floating new tab menu is saved separately, and logs and terminals can be switched', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  await d.getByRole('button', { name: '플로팅 작업 공간', exact: true }).click()
  await d.getByLabel('플로팅 작업 공간 사용').check()
  await d.locator('select').last().selectOption({ index: 1 })
  const editor = d.locator('[data-setting=floatingTerminalNewTabMenuLayout]')
  await editor.getByLabel('브라우저', { exact: true }).uncheck()
  await editor.locator('li').last().dragTo(editor.locator('li').first())
  await expect(editor.locator('li').first()).toContainText('로그')
  await d.screenshot({ path: 'test-results/settings-ko-floatingMenu.png' })
  await page.reload()
  await page.getByRole('button', { name: '플로팅 작업 공간', exact: true }).click()
  const panel = page.locator('.float-panel')
  await panel.getByRole('button', { name: '플로팅 새 탭 메뉴' }).click()
  const choices = panel.locator('.float-choices-list button')
  await expect(choices).toHaveText(['로그', '터미널', '새 탭 메뉴 편집'])
  await choices.first().click()
  await expect(panel.locator('.float-header option:checked')).toContainText('로그')
  await panel.locator('.float-header select').selectOption({ index: 0 })
  await expect(panel.locator('.xterm-rows').first()).toBeVisible()
})

test('opens a browser in the desktop floating panel and turns it into a normal tab', async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(window, {
      pitter: {
        browser: { place() {}, capture: async () => '' },
        platform: 'darwin',
        sessionToken: '',
        appVersion: 'test',
      },
    }),
  )
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Settings' })
  await d.getByRole('button', { name: 'Floating workspace', exact: true }).click()
  await d.getByLabel('Enable floating workspace').check()
  await d.getByLabel('Starting workspace').selectOption({ index: 1 })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Floating workspace', exact: true }).click()
  const panel = page.locator('.float-panel')
  await panel.getByRole('button', { name: 'Floating new tab menu' }).click()
  await panel.getByRole('button', { name: 'Browser', exact: true }).click()
  await expect(panel.locator('.float-header option:checked')).toContainText(/Browser|about:blank/)
  await panel.getByRole('button', { name: 'Dock tab' }).click()
  await expect(panel).toHaveCount(0)
})
