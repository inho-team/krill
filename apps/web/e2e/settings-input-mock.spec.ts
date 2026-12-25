import { expect, test } from '@playwright/test'

test('음성 받아쓰기 기기 설정과 브라우저별 마이크를 관리한다', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'usb', label: 'USB Mic' }],
        getUserMedia: async () => ({
          getTracks: () => [
            {
              stop: () => {
                document.body.dataset.released = 'yes'
              },
            },
          ],
        }),
      },
    }),
  )
  await page.goto('/?mock=1&lang=ko')
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await page.getByRole('button', { name: '음성 받아쓰기', exact: true }).click()
  }
  await open()
  const d = page.getByRole('dialog', { name: '설정' })
  await d.getByRole('button', { name: 'Whisper Tiny 이 모델 쓰기' }).click()
  const enabled = d.getByLabel('선택한 기기에서 받아쓰기 사용')
  await expect(enabled).toBeChecked()
  await enabled.uncheck()
  await expect(enabled).not.toBeChecked()
  await d.getByLabel('녹음 방식').selectOption('hold')
  await expect(d.getByLabel('녹음 방식')).toHaveValue('hold')
  await d.getByRole('button', { name: /마이크 접근/ }).click()
  await expect(page.locator('body')).toHaveAttribute('data-released', 'yes')
  const mic = d.getByLabel('마이크', { exact: true })
  await mic.selectOption('usb')
  const silence = d.getByLabel('무음이 이어지면 녹음 종료')
  await silence.selectOption('30')
  const key = d.getByLabel('OpenAI 받아쓰기 API 키')
  await key.scrollIntoViewIfNeeded()
  await d.screenshot({ path: 'test-results/settings-ko-voiceOptions.png' })
  await key.fill('test-only')
  page.once('dialog', (dialog) => dialog.accept())
  await d.getByRole('button', { name: '키 검증 및 저장' }).click()
  await expect(d.getByText('보호된 키가 저장되어 있습니다.')).toBeVisible()
  await expect(key).toHaveValue('')
  page.once('dialog', (dialog) => dialog.accept())
  await d.getByRole('button', { name: '키 삭제' }).click()
  await expect(d.getByText('저장된 키가 없습니다.')).toBeVisible()
  page.once('dialog', (dialog) => dialog.accept())
  await d.getByRole('button', { name: 'Whisper Tiny 삭제' }).click()
  await expect(d.locator('[data-speech-model=whisper-tiny] button')).toHaveText('내려받기')
  await page.reload()
  await open()
  await expect(mic).toHaveValue('usb')
  await expect(silence).toHaveValue('30')
})

test('받아쓰기 개인 사전과 프로젝트 사전을 구분하고 한국어 정리 결과를 미리 본다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  const d = page.getByRole('dialog', { name: '설정' })
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await d.locator('nav').getByRole('button', { name: '음성 받아쓰기', exact: true }).click()
  }
  await open()
  const scope = d.locator('[data-setting=voiceVocabulary] select')
  const word = d.getByLabel('올바른 표기')
  const alias = d.getByLabel('잘못 인식한 표현')
  await word.fill('Pitter')
  await alias.fill('피터')
  await d.getByText('단어 추가').click()
  await d.getByLabel('문장 정리 언어').selectOption('ko')
  await d.getByLabel('Pitter에서 군더더기 표현 추가 제거').check()
  const preview = d.getByLabel('Pitter 문장 정리 미리보기')
  await preview.fill('음, 피터에서는 설정을 열어 줘.')
  await expect(d.locator('output')).toHaveText('Pitter에서는 설정을 열어 줘.')
  await d.locator('output').scrollIntoViewIfNeeded()
  await d.screenshot({ path: 'test-results/settings-ko-vocabulary.png' })
  await scope.selectOption('host')
  await d.getByLabel('사전 검색').fill('타입')
  await expect(d.getByText('TypeScript', { exact: false })).toBeVisible()
  await expect(word).toHaveCount(0)
  await scope.selectOption('repo:demo')
  await word.fill('Orca')
  await alias.fill('오르카')
  await d.getByText('단어 추가').click()
  await expect(d.getByText('단어 삭제')).toBeVisible()
  await d.locator('nav').getByRole('button', { name: '프로젝트', exact: true }).click()
  await d.getByRole('combobox', { name: '프로젝트', exact: true }).selectOption('demo')
  await expect(d.locator('[data-setting=dictationTerms]')).toContainText('오르카')
  await page.reload()
  await open()
  await expect(preview).toHaveValue('')
  await expect(d.getByLabel('문장 정리 언어')).toHaveValue('ko')
  await expect(d.locator('[data-setting=voicePersonal]')).toContainText('피터')
  await d.getByRole('combobox', { name: '대상 기기', exact: true }).selectOption('mini')
  await expect(d.locator('[data-setting=voicePersonal]')).not.toContainText('피터')
  await expect(d.getByLabel('문장 정리 언어')).toHaveValue('auto')
})

test('에이전트 단축키를 여러 개 지정하고 탭 번호와 충돌을 확인한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.locator('[data-terminal-id="t1"]').click()
  await page.locator('[data-terminal-id="t2"]').click()
  const tabs = page.locator('[data-tab]')
  const dialog = page.getByRole('dialog', { name: '설정' })
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await dialog.locator('nav').getByRole('button', { name: '키보드 단축키', exact: true }).click()
  }
  await open()
  const find = dialog.getByRole('searchbox', { name: '명령 또는 키 조합 검색' })
  const filter = dialog.getByLabel('단축키 필터')
  await expect(dialog.locator('.binding-row')).toHaveCount(96)
  await expect(dialog.locator('[data-setting^="tab.newAgent."]')).toHaveCount(47)
  const bind = async (name: string, keys: string) => {
    await dialog.getByRole('button', { name, exact: true }).click()
    await page.keyboard.press(keys)
  }
  await bind('탭 1~9 선택', 'Control+Shift+3')
  await bind('현재 탭을 왼쪽으로 이동', 'Control+Shift+2')
  await expect(dialog.getByRole('alert')).toContainText('탭 1~9 선택')
  await page.keyboard.press('Control+Shift+J')
  await find.fill('Codex')
  await bind('Codex 새 탭', 'Control+Shift+U')
  await bind('Codex 새 탭 단축키 추가', 'Control+Alt+U')
  await expect(dialog.locator('[data-setting="tab.newAgent.codex"] .binding-key')).toHaveCount(2)
  await find.fill('')
  await filter.selectOption('keyChanged')
  await expect(dialog.locator('.binding-row')).toHaveCount(3)
  await dialog.locator('[data-setting="tab.newAgent.codex"]').scrollIntoViewIfNeeded()
  await dialog.screenshot({ path: 'test-results/settings-ko-agentKeys.png' })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Shift+J')
  await expect(tabs.first()).toHaveText('cargo build')
  await page.keyboard.press('Control+Shift+2')
  await expect(tabs.nth(1).getByRole('tab')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Control+Alt+U')
  await expect(page.locator('[data-agent-pane]:visible')).toBeVisible()
  await page.keyboard.press('Control+Shift+U')
  await expect(tabs).toHaveCount(4)
  await open()
  await find.fill('Ctrl+Alt+U')
  await expect(dialog.locator('.binding-row')).toHaveCount(1)
  await dialog.locator('[data-setting="tab.newAgent.codex"]').getByRole('button', { name: /삭제/ }).last().click()
  await expect(dialog.locator('.binding-row')).toHaveCount(0)
  await find.fill('')
  page.once('dialog', (d) => d.accept())
  await dialog.getByRole('button', { name: '단축키 전체 초기화' }).click()
  await filter.selectOption('keyChanged')
  await expect(dialog.locator('.binding-row')).toHaveCount(0)
})

test('단축키 파일을 미리 보고 충돌이 없는 명령을 적용한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.locator('nav').getByRole('button', { name: '키보드 단축키', exact: true }).click()
  const upload = (keybindings: Record<string, string>) =>
    dialog.getByLabel('단축키 파일 가져오기').setInputFiles({
      name: 'keybindings.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 1, keybindings })),
    })
  const apply = dialog.getByRole('button', { name: '단축키 적용' })
  await upload({ 'tab.moveRight': 'Ctrl+Alt+U', 'tab.moveLeft': 'Ctrl+Alt+U' })
  await expect(apply).toBeDisabled()
  await upload({ 'tab.moveRight': 'Ctrl+Alt+U', 'tab.newAgent.codex': 'Ctrl+Shift+U', 'tab.unknown': 'Ctrl+Alt+Q' })
  await expect(apply).toBeEnabled()
  await expect(dialog.getByText(/1개를 건너뛰었습니다/)).toBeVisible()
  await dialog.screenshot({ path: 'test-results/settings-ko-keyImport.png' })
  await apply.click()
  await dialog.getByLabel('단축키 필터').selectOption('keyChanged')
  await expect(dialog.locator('.binding-row')).toHaveCount(2)
})

test('터미널 분할 창 단축키로 현재 창만 검색하고 확대와 이동 후 복원한다', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'pitter.shortcuts.v1',
      JSON.stringify({
        terminalFind: 'Control+Alt+KeyF',
        terminalNextPane: 'Control+Alt+KeyN',
        terminalPrevPane: 'Control+Alt+KeyP',
        terminalExpand: 'Control+Alt+KeyU',
        splitRight: 'Control+Alt+KeyD',
      }),
    ),
  )
  await page.goto('/?mock=1&lang=ko&imageSample')
  await page.locator('[data-kind="terminal"]').first().click()
  const inputs = page.locator('[data-pane] .xterm-helper-textarea')
  const first = inputs.first()
  await expect(page.locator('.xterm-rows').first()).toContainText('user@host')
  await first.press('Control+Alt+F')
  const search = page.getByRole('textbox', { name: '터미널에서 찾기' })
  await expect(search).toBeFocused()
  await search.fill('user@host')
  const count = page.locator('[data-terminal-search]').getByRole('status')
  await expect(count).toHaveText(/[1-9]\d*\/[1-9]\d*/)
  await page.getByRole('button', { name: '대소문자 구분' }).click()
  await search.fill('USER@HOST')
  await expect(count).toHaveText('검색 결과 없음')
  await search.fill('user@host')
  await expect(count).toHaveText(/[1-9]\d*\/[1-9]\d*/)
  await page.screenshot({ path: 'test-results/settings-ko-terminalSearch.png' })
  await search.press('Escape')
  await expect(first).toBeFocused()
  await first.press('Control+Alt+D')
  await expect(inputs).toHaveCount(2)
  await first.press('Control+Alt+N')
  await expect(inputs.last()).toBeFocused()
  await inputs.last().press('Control+Alt+U')
  await expect(first).toBeHidden()
  await inputs.last().press('Control+Alt+P')
  await expect(first).toBeFocused()
  await expect(inputs.last()).toBeHidden()
  await first.press('Control+Alt+U')
  await expect(inputs.last()).toBeVisible()
  await expect(first).toBeFocused()
})

test('이전 전역 단축키를 보존하고 터미널 복사와 붙여넣기를 입력 창으로 제한한다', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'pitter.shortcuts.v1',
      JSON.stringify({
        newMenu: 'Alt+KeyZ',
        terminalSelect: 'Control+Alt+KeyA',
        terminalPaste: 'Control+Alt+KeyV',
        terminalCopy: 'Control+Alt+KeyC',
        terminalFind: 'Control+Alt+KeyF',
      }),
    )
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text
        },
        readText: async () => {
          document.body.dataset.paste = 'yes'
          return 'sample'
        },
      },
    })
  })
  await page.goto('/?mock=1&lang=ko&imageSample')
  await page.locator('[data-kind="terminal"]').first().click()
  const input = page.locator('.xterm-helper-textarea').first()
  await expect(page.locator('.xterm-rows').first()).toContainText('user@host')
  await input.press('Control+Alt+A')
  await input.press('Control+Alt+C')
  await expect(page.locator('body')).toHaveAttribute('data-copied', /user@host/)
  await input.press('Control+Alt+F')
  await page.getByRole('textbox', { name: '터미널에서 찾기' }).press('Control+Alt+V')
  await expect(page.locator('body')).not.toHaveAttribute('data-paste', 'yes')
  await page.keyboard.press('Escape')
  await input.press('Control+Alt+V')
  await expect(page.locator('body')).toHaveAttribute('data-paste', 'yes')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.locator('nav').getByRole('button', { name: '키보드 단축키', exact: true }).click()
  await expect(dialog.locator('[data-setting=editorWrap] .binding-key')).toContainText('미지정')
  await dialog.getByLabel('단축키 필터').selectOption('keyConflicts')
  await expect(dialog.locator('.binding-row')).toHaveCount(0)
})

test('Claude 캐시 타이머를 검색하고 워크트리와 세션의 만료 시각과 초기화를 확인한다', async ({ page }) => {
  const start = new Date('2026-12-25T00:00:00Z')
  await page.clock.setFixedTime(start)
  await page.goto('/?mock=1&lang=ko&cacheSample')
  const open = () => page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  const find = async (key: string) => {
    await d.getByRole('searchbox').fill(key)
    await d.getByRole('searchbox').press('Enter')
  }
  const enabled = d.getByLabel('사이드바에 프롬프트 캐시 타이머 표시', { exact: true })
  const ttl = d.getByLabel('프롬프트 캐시 유지 시간', { exact: true })
  const tree = page.locator('[data-kind=worktree] [data-cache-state]')
  const session = page.locator('[data-kind=agent] [data-cache-state]')
  await expect(page.locator('[data-kind=agent]').first()).toBeVisible()
  await expect(tree).toHaveCount(0)
  await open()
  await find('promptCacheTimerEnabled')
  await expect(enabled).toBeFocused()
  await expect(enabled).not.toBeChecked()
  await expect(ttl).toHaveCount(0)
  await enabled.check()
  await expect(ttl).toHaveValue('300000')
  await d.screenshot({ path: 'test-results/settings-ko-cacheTimer.png' })
  await page.keyboard.press('Escape')
  await expect(tree).toHaveText('0:55')
  await expect(session).toHaveText('0:55')
  await expect(session).toHaveAttribute('data-cache-state', 'warning')
  await page.clock.setFixedTime(new Date(start.getTime() + 55_000))
  await expect(session).toHaveAttribute('data-cache-state', 'expired')
  await expect(tree).toHaveAttribute('title', /예상 유지 시간이 지났습니다/)
  await open()
  await find('Prompt cache duration')
  await expect(ttl).toBeFocused()
  await ttl.selectOption('3600000')
  await page.keyboard.press('Escape')
  await expect(session).toHaveText('55:00')
  await expect(tree).toHaveAttribute('data-cache-state', 'active')
  await page.screenshot({ path: 'test-results/settings-ko-cacheSidebar.png' })
  await open()
  await find('promptCacheTtlMs')
  await expect(ttl).toHaveValue('3600000')
  await d
    .locator('.prefs-group')
    .filter({ has: page.getByText('Claude 프롬프트 캐시', { exact: true }) })
    .getByRole('button', { name: '이 그룹 초기화' })
    .click()
  await expect(enabled).not.toBeChecked()
  await expect(ttl).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(session).toHaveCount(0)
  await expect(tree).toHaveCount(0)
})

test('앱 레일 바로가기를 숨겨도 칸반 단축키가 열리고 플러그인으로 이동한 후 초기화한다', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('pitter.shortcuts.v1', JSON.stringify({ taskBoard: 'Control+Alt+KeyY' })),
  )
  await page.goto('/?mock=1&lang=ko')
  const rail = page.locator('.rail')
  const board = rail.getByRole('button', { name: '칸반 보드' })
  const plugins = rail.getByRole('button', { name: '플러그인 열기' })
  const d = page.getByRole('dialog', { name: '설정' })
  const general = () => d.locator('nav').getByRole('button', { name: '일반', exact: true }).click()
  const buttons = d.locator('section.prefs-group').filter({ hasText: '앱 레일 바로가기' })
  await expect(board).toBeVisible()
  await expect(plugins).toHaveCount(0)
  await rail.getByRole('button', { name: '설정', exact: true }).click()
  await d.getByRole('searchbox').fill('showPluginsButton')
  await d.getByRole('searchbox').press('Enter')
  const field = buttons.getByLabel('앱 레일에 플러그인 버튼 표시')
  await expect(field).toBeFocused()
  await field.check()
  await buttons.getByLabel('앱 레일에 칸반 보드 버튼 표시').uncheck()
  await expect(buttons.getByRole('checkbox')).toHaveCount(4)
  await buttons.scrollIntoViewIfNeeded()
  await d.screenshot({ path: 'test-results/settings-ko-railButtons.png' })
  await page.keyboard.press('Escape')
  await expect(board).toHaveCount(0)
  await page.keyboard.press('Control+Alt+Y')
  const tickets = page.getByRole('dialog', { name: '티켓 보드' })
  await expect(tickets).toBeVisible()
  await tickets.getByRole('button', { name: '닫기', exact: true }).click()
  await plugins.click()
  await expect(d.getByRole('button', { name: '플러그인 설치', exact: true })).toBeVisible()
  await general()
  await expect(field).toBeChecked()
  await buttons.getByRole('button', { name: '이 그룹 초기화' }).click()
  await page.keyboard.press('Escape')
  await expect(board).toBeVisible()
  await expect(plugins).toHaveCount(0)
})

test('원격 기기에서는 앱 레일의 로컬 관리 버튼을 바꿀 수 없다', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=ko')
  await page.locator('.rail').getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  await d.locator('nav').getByRole('button', { name: '일반', exact: true }).click()
  const buttons = d.locator('section.prefs-group').filter({ hasText: '앱 레일 바로가기' })
  await expect(buttons.getByRole('checkbox')).toHaveCount(1)
  await expect(buttons.getByLabel('앱 레일에 칸반 보드 버튼 표시')).toBeChecked()
  await d.getByRole('searchbox').fill('showPluginsButton')
  await expect(d.locator('nav').getByRole('button')).toHaveCount(0)
})

test('채널 모드에서 설정 탐색은 채널 테마를 따르고 일반 모드로 돌아가면 복원된다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  const nav = d.locator('nav')
  const original = await nav.evaluate((el) => getComputedStyle(el).backgroundColor)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '채널 보기', exact: true }).click()
  await page.getByRole('button', { name: '설정', exact: true }).click()
  await expect(page.locator('.ch-mode .settings-sidebar')).toBeVisible()
  for (const theme of ['dark', 'light'] as const) {
    await d.getByRole('button', { name: theme === 'light' ? '라이트' : '다크', exact: true }).click()
    await expect
      .poll(() => page.locator('html').evaluate((el) => el.classList.contains('light')))
      .toBe(theme === 'light')
    const colors = await nav.evaluate((el) => {
      const probe = document.createElement('div')
      el.append(probe)
      function color(name: string) {
        probe.style.color = 'var(--ch-' + name + ')'
        return getComputedStyle(probe).color
      }
      const palette = { side: color('side'), selected: color('selected'), ink: color('ink'), muted: color('secondary') }
      probe.remove()
      return palette
    })
    await expect(nav).toHaveCSS('background-color', colors.side)
    await expect(nav).toHaveCSS('color', colors.ink)
    await expect(nav.locator('.settings-group').first()).toHaveCSS('color', colors.muted)
    await expect(nav.locator('[aria-current]').first()).toHaveCSS('background-color', colors.selected)
    await d.screenshot({ path: 'test-results/settings-ko-channel' + theme + '.png' })
  }
  await d.getByRole('button', { name: '다크', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '기본 보기', exact: true }).last().click()
  await page.getByRole('button', { name: '설정', exact: true }).click()
  await expect(nav).toHaveCSS('background-color', original)
})

test('모델별 언어 지원과 오류율을 비교하고 기기 다운로드와 클라우드 키를 구분한다', async ({ page }) => {
  await page.setViewportSize({ width: 1050, height: 920 })
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  await page.getByRole('button', { name: '음성 받아쓰기', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  const catalog = d.locator('[data-setting="voiceCompare"]')
  const language = catalog.getByLabel('비교할 언어')
  await expect(language).toHaveValue('ko')
  await expect(language.locator('option')).toHaveCount(57)
  const whisper = catalog.locator('[data-speech-model="whisper-tiny"]')
  await expect(whisper).toContainText('문자 오류율 24.9%')
  await expect(catalog.getByText('선택한 언어 미지원')).toBeVisible()
  await catalog.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await d.screenshot({ path: 'test-results/settings-ko-voiceCompare.png' })
  await language.selectOption('en')
  await expect(whisper).toContainText('단어 오류율 13%')
  await expect(d.getByLabel('선택한 기기에서 받아쓰기 사용')).not.toBeChecked()
  await catalog.getByLabel('인식 위치').selectOption('cloud')
  await expect(catalog.getByText('키 필요')).toBeVisible()
  await expect(catalog.locator('[data-speech-model] button')).toHaveCount(0)
  await catalog.getByRole('button', { name: 'OpenAI 받아쓰기 API 키' }).click()
  const key = d.getByLabel('OpenAI 받아쓰기 API 키')
  await expect(key).toBeFocused()
  await key.fill('mock-only')
  page.once('dialog', (dialog) => dialog.accept())
  await d.getByRole('button', { name: '키 검증 및 저장' }).click()
  await catalog.getByRole('button', { name: 'OpenAI 이 모델 쓰기' }).click()
  await expect(catalog.getByRole('status')).toHaveText('사용 중')
  await expect(key).toHaveValue('')
  await catalog.getByLabel('인식 위치').selectOption('device')
  const sense = catalog.locator('[data-speech-model="sense-voice-zh-en-ja-ko-yue"]')
  await sense.getByRole('button', { name: 'SenseVoice 내려받기' }).click()
  await expect(whisper.getByRole('button', { name: 'Whisper Tiny 삭제' })).toBeDisabled()
  await sense.getByRole('button', { name: 'SenseVoice 이 모델 쓰기' }).click()
  await expect(sense.getByRole('status')).toHaveText('사용 중')
  await expect(language).toHaveValue('en')
  await expect(d.getByLabel('선택한 기기에서 받아쓰기 사용')).toBeChecked()
})
