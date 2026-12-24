import { expect, test } from '@playwright/test'

// 가짜 API로 설정(시안 4.9절)·상태 표시줄 사용량(4.0.6절)·모바일 설정(5.13절)을 확인한다.
test('settings dialog sizes, light theme reaches open terminals', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  // xterm 테마 글자색은 .xterm-rows에 실린다(--text2).
  const rows = page.locator('.xterm-rows').first()
  await expect(rows).toBeVisible()
  await expect(rows).toHaveCSS('color', 'rgb(212, 212, 212)')

  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  const box = (await dialog.boundingBox())!
  expect(box.width).toBeLessThanOrEqual(1040)
  expect(box.height).toBeLessThanOrEqual(760)
  expect((await dialog.locator('nav').boundingBox())!.width).toBe(220)
  expect((await dialog.getByRole('button', { name: 'General' }).boundingBox())!.height).toBe(34)

  await dialog.getByRole('button', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await expect(page.locator('.kr').first()).toHaveCSS('background-color', 'rgb(250, 250, 248)')
  await expect(rows).toHaveCSS('color', 'rgb(42, 44, 49)')

  await dialog.getByRole('button', { name: 'Accent #8FB4FF' }).click()
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.querySelector('.kr')!).getPropertyValue('--accent').trim()),
    )
    .toBe('#8FB4FF')
  await dialog.getByRole('button', { name: 'Close' }).click()
})

test('status bar usage chips open Connected AI and the plug opens Daemons', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const chip = page.getByRole('button', { name: /^Claude Code · 5-hour limit 62%/ })
  await expect(chip).toHaveText('62%')
  expect((await chip.boundingBox())!.height).toBe(26)
  await expect(page.getByRole('button', { name: /^Codex/ })).toHaveText('28%')
  await chip.click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog.getByRole('heading', { level: 1 }).or(dialog.getByText('Connected AI').nth(1))).toBeVisible()
  await expect(dialog.getByRole('region', { name: 'MacBook' }).getByText('5-hour limit').first()).toBeVisible()
  await expect(dialog.getByRole('region', { name: 'Mac mini' }).getByText('Not connected')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.getByLabel(/remote devices connected/).click()
  await expect(
    page
      .getByRole('dialog', { name: 'Settings' })
      .getByText(/Connected · \d+ms|Connected/)
      .first(),
  ).toBeVisible()
})

test('phone settings is a full screen with usage and theme', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'MacBook' }).getByText('62%')).toBeVisible()
  await page.getByRole('button', { name: 'Light' }).click()
  await expect(page.locator('html')).toHaveClass(/light/)
  await page.getByRole('button', { name: 'System' }).click()
  await expect(page.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0)
})

test('screen viewing: turn off at once, turn on after a warning, phone shows state only', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByLabel(/remote devices connected/).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await expect(dialog.getByText('Screen viewing · on')).toBeVisible()
  await expect(dialog.getByText(/allow krill Screen: Accessibility/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Turn off' }).click()
  await expect(dialog.getByText('Screen viewing · off')).toBeVisible()
  await expect(dialog.getByText(/allow krill Screen/)).toHaveCount(0)
  await page.screenshot({ path: 'test-results/screen-switch-off.png' })
  await dialog.getByRole('button', { name: 'Turn on' }).click()
  await expect(dialog.getByText(/sitting in front of it/)).toBeVisible()
  await page.screenshot({ path: 'test-results/screen-switch-confirm.png' })
  await dialog.getByRole('button', { name: 'Turn on screen' }).click()
  await expect(dialog.getByText('Screen viewing · on')).toBeVisible()
  await expect(dialog.getByText(/allow krill Screen: Accessibility/)).toBeVisible()
  await page.screenshot({ path: 'test-results/screen-switch-on.png' })
})

test('phone settings shows the screen state without buttons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const region = page.getByRole('region', { name: 'Mac mini · Screen viewing' })
  await expect(region.getByText('Screen viewing · on')).toBeVisible()
  await expect(region.getByRole('button')).toHaveCount(0)
  await region.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/screen-switch-phone.png' })
})

test('system theme follows the OS into open terminals', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const rows = page.locator('.xterm-rows').first()
  await expect(rows).toHaveCSS('color', 'rgb(212, 212, 212)')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'System' }).click()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click()
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveClass(/light/)
  await expect(rows).toHaveCSS('color', 'rgb(42, 44, 49)')
})

test('설정 검색에서 터미널로 이동하고 변경한 글꼴을 열린 터미널에 적용한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.locator('[data-kind="terminal"]').first().click()
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.screenshot({ path: 'test-results/settings-general.png' })
  const search = dialog.getByRole('searchbox')
  await search.fill('cursor')
  await search.press('Enter')
  await dialog.getByLabel('터미널 글꼴').selectOption('jetbrains:14')
  await dialog.getByRole('button', { name: '세로선' }).click()
  await expect(page.locator('.xterm-rows').first()).toHaveCSS('font-size', '14px')
  await dialog.screenshot({ path: 'test-results/settings-terminal.png' })
  await dialog.getByRole('button', { name: '일반' }).click()
  await dialog.getByRole('button', { name: '터미널', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '세로선' })).toHaveAttribute('aria-pressed', 'true')
})

test('하위 옵션으로 이동해 열린 터미널의 표시를 바꾸고 한 그룹만 복원한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const rows = page.locator('.xterm-rows').first()
  await expect(rows).toBeVisible()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  const search = dialog.getByRole('searchbox')
  await search.fill('스크롤 감도')
  await search.press('Enter')
  await expect(dialog.getByLabel('Scroll sensitivity', { exact: true })).toBeFocused()
  await dialog.getByLabel('Scroll sensitivity', { exact: true }).selectOption('2')
  await dialog.getByLabel('Line height').selectOption('1.2')
  await dialog.getByLabel('Font weight', { exact: true }).selectOption('600')
  await expect(rows.locator('span:not(.xterm-bold)').first()).toHaveCSS('font-weight', '600')
  await dialog
    .locator('section.prefs-group')
    .filter({ hasText: 'Typography' })
    .getByRole('button', { name: 'Reset group' })
    .click()
  await expect(dialog.getByLabel('Line height')).toHaveValue('1.7')
  await expect(dialog.getByLabel('Scroll sensitivity', { exact: true })).toHaveValue('2')
})

test('Orca 설정을 선택한 기기에만 저장하고 읽기 전용 항목은 보호한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('searchbox').fill('Stop idle chat agents')
  await dialog.getByRole('searchbox').press('Enter')
  await expect(dialog.getByLabel('Stop idle chat agents after')).toBeFocused()
  const picker = dialog.getByLabel('Target device')
  await picker.selectOption('mac')
  const idle = dialog.getByLabel('Stop idle chat agents after')
  await idle.selectOption('120')
  await expect(idle).toHaveValue('120')
  await picker.selectOption('mini')
  await expect(idle).toHaveValue('30')
  await picker.selectOption('mac')
  await expect(idle).toHaveValue('120')
  await expect(dialog.locator('[data-setting="host-workerDepth"]')).toContainText('Read only')
  await dialog.screenshot({ path: 'test-results/settings-host.png' })
  const history = dialog.getByLabel('Delete Orca chats with workspaces')
  page.once('dialog', async (prompt) => {
    expect(prompt.message()).toContain('previously deleted')
    await prompt.dismiss()
  })
  await history.click()
  await expect(history).not.toBeChecked()
  page.once('dialog', (prompt) => prompt.accept())
  await history.check()
  await expect(dialog.getByLabel('Delete Claude Code and Codex history with workspaces')).not.toBeChecked()
  await history.uncheck()
  await dialog.getByLabel('External worktrees by default').selectOption('show')
  const providers = dialog.getByRole('group', { name: 'Visible task providers' })
  await expect(providers.getByLabel('GitHub')).toBeDisabled()
  await providers.getByLabel('Jira').uncheck()
  const provider = dialog.getByLabel('Default task provider')
  await expect(provider.locator('option[value=jira]')).toHaveCount(0)
  await provider.selectOption('linear')
  await expect(providers.getByLabel('Linear')).toBeDisabled()
  await picker.selectOption('mini')
  await expect(dialog.getByLabel('External worktrees by default')).toHaveValue('hide')
  await expect(providers.getByLabel('Jira')).toBeChecked()
})

test('채팅의 본문 크기와 맞춤법 설정이 열린 채팅에 적용된다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'Chat', exact: true }).click()
  await dialog.getByLabel('Chat font size').selectOption('18')
  await dialog.getByLabel('Check spelling in composer').uncheck()
  await expect(page.locator('.chat [role="log"]').first()).toHaveCSS('font-size', '18px')
  await expect(page.locator('.chat textarea').first()).toHaveAttribute('spellcheck', 'false')
  await dialog.screenshot({ path: 'test-results/settings-chat.png' })
})

test('직접 지정한 단축키가 새로고침해도 남고, 중복을 막고 초기화한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const open = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Keyboard shortcuts' }).click()
    return dialog
  }
  const dialog = await open()
  const key = dialog.getByRole('button', { name: 'Show files', exact: true })
  await key.click()
  await page.keyboard.press('Control+Backquote')
  await expect(dialog.getByRole('alert')).toContainText('New terminal')
  await page.keyboard.press('Control+Shift+U')
  await expect(key).toHaveText('Ctrl + Shift + U')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  await page.keyboard.press('Control+Shift+U')
  await expect(page.getByRole('tab', { name: 'Files', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: 'Files', exact: true })).toHaveAttribute('title', /Ctrl \+ Shift \+ U/)
  await open()
  await expect(key).toHaveText('Ctrl + Shift + U')
  await dialog.locator('[data-setting="files"]').getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(key).toHaveText(/^(Ctrl|⌘) \+ Shift \+ E$/)
})

test('dictation uses a downloaded model on the selected device', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Voice dictation' }).click()
  const model = page.locator('[data-speech-model=whisper]')
  await model.getByRole('button').click()
  await expect(model.getByRole('status')).toHaveText('In use')
})
test('project changes require selection and survive reopening', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'Projects', exact: true }).click()
  await expect(dialog.getByLabel('Fork sync')).toHaveCount(0)
  await dialog.getByRole('combobox', { name: 'Project', exact: true }).selectOption('demo')
  await dialog.getByLabel('Fork sync').selectOption('off')
  await dialog.getByLabel('Enable source control AI').selectOption('off')
  await dialog.getByLabel('Create draft PRs by default').selectOption('on')
  await dialog.getByRole('button', { name: 'General', exact: true }).click()
  await dialog.getByRole('button', { name: 'Projects', exact: true }).click()
  await dialog.getByRole('combobox', { name: 'Project', exact: true }).selectOption('demo')
  await expect(dialog.getByLabel('Fork sync')).toHaveValue('off')
  await expect(dialog.getByLabel('Enable source control AI')).toHaveValue('off')
  await expect(dialog.getByLabel('Create draft PRs by default')).toHaveValue('on')
  await dialog.getByLabel('Create draft PRs by default').selectOption('inherit')
  await expect(dialog.getByLabel('Create draft PRs by default')).toHaveValue('inherit')
})

test('agent model and effort are isolated by agent', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings' }).click()
  const d = page.getByRole('dialog', { name: 'Settings' })
  await d.getByRole('button', { name: 'Agent launch' }).click()
  await d.getByLabel('Default model ID').fill('test-model')
  await d.getByRole('button', { name: 'Save', exact: true }).click()
  await d.getByRole('combobox', { name: 'Reasoning effort' }).selectOption('medium')
  const picker = d.getByRole('combobox', { name: 'Agent', exact: true })
  await picker.selectOption('claude')
  await expect(d.getByLabel('Default model ID')).toHaveValue('')
  await picker.selectOption('codex')
  await expect(d.getByLabel('Default model ID')).toHaveValue('test-model')
  await expect(d.getByRole('combobox', { name: 'Reasoning effort' })).toHaveValue('medium')
})
test('custom branch prefix is editable only for the custom strategy', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings' }).click()
  const d = page.getByRole('dialog', { name: 'Settings' })
  await d.getByRole('button', { name: 'Orca device settings' }).click()
  const field = d.getByLabel('Custom branch prefix')
  await expect(field).toBeDisabled()
  await d.getByRole('combobox', { name: 'Branch prefix', exact: true }).selectOption('custom')
  await field.fill('feature')
  await d.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(field).toHaveValue('feature')
})

test('기기별 설정을 오갈 때 대상이 첫 번째 기기로 바뀌지 않는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings' }).click()
  const d = page.getByRole('dialog', { name: 'Settings' })
  await d.getByRole('button', { name: 'Agent launch' }).click()
  const picker = d.getByLabel('Target device')
  await picker.selectOption('mini')
  for (const name of ['Projects', 'Voice dictation', 'Orca device settings', 'Agent launch']) {
    await d.getByRole('button', { name, exact: true }).click()
    await expect(picker).toHaveValue('mini')
  }
})

test('정리 규칙을 편집하면 이전 미리보기와 저장 확인을 무효화한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings' }).click()
  const d = page.getByRole('dialog', { name: 'Settings' })
  await d.getByRole('button', { name: 'Workspace cleanup' }).click()
  await d.getByLabel('Delete merged workspaces').check()
  const preview = d.getByRole('button', { name: 'Preview cleanup' })
  const save = d.getByRole('button', { name: 'Save cleanup rules' })
  await preview.click()
  await expect(d.getByText('Demo / merged-branch')).toBeVisible()
  await expect(save).toBeDisabled()
  const confirm = d.getByLabel(/I understand that scheduled/)
  await confirm.check()
  await d.getByLabel('Delete unchanged workspaces').check()
  await expect(save).toHaveCount(0)
  await d.getByRole('spinbutton').fill('9')
  await preview.click()
  await expect(confirm).not.toBeChecked()
  await confirm.check()
  await save.click()
  await expect(d.getByText('Cleanup rules saved.')).toBeVisible()
})

test('한국어 설정 화면은 좁은 데스크톱에서도 본문이 가로로 넘치지 않는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  for (const [id, name] of Object.entries({
    general: '일반',
    guide: '초기 설정 안내',
    fonts: '글꼴',
    conversation: '채팅',
    terminal: '터미널',
    floating: '플로팅 작업 공간',
    privacy: '개인정보와 진단',
    dev: '개발자 도구',
    editor: '편집기',
    review: 'Git 및 리뷰',
    shortcuts: '키보드 단축키',
    launch: '에이전트 실행',
    projects: '프로젝트',
    cleanup: '워크스페이스 정리',
    dictation: '음성 받아쓰기',
    host: 'Orca 기기 설정',
    quick: '빠른 명령',
    plugins: '플러그인',
    mcp: 'MCP 서버',
    profiles: '브라우저 프로필',
    automations: '자동화',
    ssh: 'SSH 호스트',
    account: 'Orca 계정',
    providers: 'AI 계정 전환',
    integrations: '서비스 연동',
    links: '공유 링크',
    permissions: '개발자 권한',
    emulator: '모바일 에뮬레이터',
  })) {
    await d.locator('nav').getByRole('button', { name, exact: true }).click()
    if (id === 'projects') await d.getByRole('combobox', { name: '프로젝트', exact: true }).selectOption('demo')
    if (id === 'cleanup' || id === 'host' || id === 'launch')
      await expect(d.locator('.prefs-list input').first()).toBeVisible()
    if (id === 'dictation') await expect(d.locator('[data-speech-model]').first()).toBeVisible()
    await d.screenshot({ path: 'test-results/settings-ko-' + id + '.png' })
    await page.setViewportSize({ width: 820, height: 680 })
    const body = d.locator(':scope > section > div').last()
    expect(await body.evaluate((e) => e.scrollWidth - e.clientWidth), name).toBeLessThanOrEqual(1)
    await page.setViewportSize({ width: 1440, height: 900 })
  }
})

test('터미널 테마 31개와 기본 색상을 제공하고 밝은 모드 전환을 열린 터미널에 반영한다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind="terminal"]').first().click()
  const rows = page.locator('.xterm-rows').first()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByRole('button', { name: 'System', exact: true }).click()
  await dialog.getByRole('button', { name: 'Terminal', exact: true }).click()
  const base = dialog.getByLabel('Base terminal theme', { exact: true })
  await expect(base.locator('option')).toHaveCount(32)
  await base.selectOption('Ghostty Default Style Dark')
  await expect(rows).toHaveCSS('color', 'rgb(255, 255, 255)')
  const light = dialog.getByLabel('Light terminal theme', { exact: true })
  await light.selectOption('Builtin Tango Light')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(rows).toHaveCSS('color', 'rgb(46, 52, 52)')
  await dialog.getByLabel('Use a separate light theme', { exact: true }).uncheck()
  await expect(light).toBeDisabled()
  await expect(rows).toHaveCSS('color', 'rgb(255, 255, 255)')
  await dialog
    .locator('section.prefs-group')
    .filter({ hasText: 'Terminal colors' })
    .getByRole('button', { name: 'Reset group' })
    .click()
  await expect(rows).toHaveCSS('color', 'rgb(42, 44, 49)')
})

test('기기 기본 규칙과 프로젝트 예외를 구분하고 실행 기록과 프로필을 표시한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Settings' })
  const open = (name: string) => d.locator('nav').getByRole('button', { name, exact: true }).click()
  await open('Workspace cleanup')
  await d.getByText(/Hourly cleanup/).click()
  await expect(d.getByText('Demo / old-branch · Deleted')).toBeVisible()
  const scope = d.getByLabel('Rule scope')
  await scope.selectOption('demo')
  const policy = d.getByLabel('Project cleanup policy')
  const merged = d.getByLabel('Delete merged workspaces')
  await expect(merged).toBeDisabled()
  await policy.selectOption('custom')
  await merged.check()
  const save = async () => {
    await d.getByRole('button', { name: 'Preview cleanup' }).click()
    await d.getByLabel(/I understand that scheduled/).check()
    await d.getByRole('button', { name: 'Save cleanup rules' }).click()
    await expect(d.getByText('Cleanup rules saved.')).toBeVisible()
  }
  await save()
  await scope.selectOption('')
  await expect(merged).not.toBeChecked()
  await scope.selectOption('demo')
  await expect(merged).toBeChecked()
  await policy.selectOption('off')
  await save()
  await open('Projects')
  await d.getByRole('combobox', { name: 'Project', exact: true }).selectOption('demo')
  await d.getByLabel('Project browser profile').selectOption('default')
  await open('Workspace cleanup')
  await scope.selectOption('demo')
  await expect(policy).toHaveValue('off')
  await policy.selectOption('custom')
  await expect(d.getByLabel(/Delete bot workspaces/)).not.toBeChecked()
  await policy.selectOption('inherit')
  await expect(d.getByLabel(/Delete bot workspaces/)).toBeChecked()
  await save()
  await open('Projects')
  await d.getByRole('combobox', { name: 'Project', exact: true }).selectOption('demo')
  await expect(d.getByLabel('Project browser profile')).toHaveValue('default')
  await d.getByLabel('Project browser profile').selectOption('')
  await expect(d.getByLabel('Project browser profile')).toHaveValue('')
})
