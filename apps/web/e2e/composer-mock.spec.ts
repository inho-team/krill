import { expect, test } from '@playwright/test'

// 입력창의 첨부, 권한, 음성 입력. 마이크는 브라우저가 내는 시험 소리를 쓴다.
test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
})
test('파일을 끌어 놓고, 권한을 바꾸고, 마이크로 들은 말을 넣는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
  const composer = page.locator('[data-composer]')
  const drop = await page.evaluateHandle(() => {
    const d = new DataTransfer()
    d.items.add(new File(['x'], '여백.png', { type: 'image/png' }))
    return d
  })
  await composer.dispatchEvent('drop', { dataTransfer: drop })
  await expect(composer.getByText('여백.png')).toBeVisible()
  // 붙인 그림의 번호가 본문에 들어간다.
  await expect(composer.locator('[data-image-reference]')).toHaveText(['이미지 #1'])

  await composer.getByRole('button', { name: '권한' }).click()
  await page.getByRole('menuitemradio', { name: /편집 자동 승인/ }).click()
  await expect(composer.getByRole('button', { name: '권한' })).toHaveAccessibleName('권한 편집 자동 승인')

  await composer.getByRole('button', { name: '음성 입력' }).click()
  await page.getByRole('button', { name: 'Whisper Tiny 이 모델 쓰기' }).click()
  await composer.getByRole('button', { name: '음성 입력' }).click()
  // 마이크 소리가 실제로 모여 나가야 들은 글이 온다.
  await expect(composer.getByText('첨부한 화면을', { exact: true })).toBeVisible()
  await composer.getByRole('button', { name: '음성 입력 끝내기' }).click()
  // 들은 말은 그림 번호를 지우지 않고 그 뒤에 이어진다.
  await expect(composer.getByRole('textbox')).toHaveValue(/^\[\s*이미지\s#1\s*\] 첨부한 화면을 보고 여백을 고쳐 줘$/)
})

test('후속 질문 추천은 선택한 뒤에만 입력하고 전송하지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=ko&chat=suggestions')
  await page.getByRole('button', { name: 'Bots', exact: true }).click()
  await page.locator('[data-member="m1"] button').first().click()
  const box = page.locator('[data-composer] textarea')
  const suggestion = page.locator('[data-prompt-suggestion]')
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    const d = page.getByRole('dialog', { name: '설정' })
    await d.getByRole('button', { name: '채팅', exact: true }).click()
    return d.getByLabel('후속 질문 추천')
  }
  await expect(box).toBeVisible()
  await expect(suggestion).toBeVisible()
  const check = await open()
  await expect(check).toBeChecked()
  await check.uncheck()
  await expect(suggestion).toHaveCount(0)
  await check.check()
  await page.keyboard.press('Escape')
  await expect(suggestion).toBeVisible()
  const expected = '실패한 테스트의 원인을 확인해 줘'
  await page.screenshot({ path: 'test-results/settings-ko-suggestion.png' })
  await box.fill('직접 작성')
  await expect(suggestion).toHaveCount(0)
  await box.fill('')
  await box.press('Tab')
  await expect(box).toHaveValue(expected)
  await expect(page.getByRole('log')).not.toContainText(expected)
  await box.fill('')
  await expect(suggestion).toHaveCount(0)
})

test('Codex 모델 기억은 직접 켜며 새 모델에 이전 추론 강도를 표시하지 않는다', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  const settings = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    const d = page.getByRole('dialog', { name: '설정' })
    await d.getByRole('button', { name: '채팅', exact: true }).click()
    return d
  }
  const dialog = await settings()
  const check = dialog.getByLabel('Codex 모델과 추론 강도 기억')
  await expect(check).not.toBeChecked()
  await check.check()
  await check.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await dialog.screenshot({ path: 'test-results/settings-ko-rememberCodex.png' })
  await page.keyboard.press('Escape')
  await settings()
  await expect(check).toBeChecked()
  await page.keyboard.press('Escape')
  await page.locator('[data-terminal-id="t1"]').click()
  await page.getByRole('button', { name: '새 탭', exact: true }).click()
  await page.getByRole('menuitem', { name: /Codex/ }).first().click()
  const model = page.getByRole('button', { name: /^모델( |$)/ })
  await model.click()
  await page.getByRole('menuitemradio', { name: /High/ }).click()
  await expect(model).toContainText('High')
  await model.click()
  await page.getByRole('menuitemradio', { name: /Sonnet/ }).click()
  await expect(model).toContainText('Sonnet')
  await expect(model).not.toContainText('High')
})
