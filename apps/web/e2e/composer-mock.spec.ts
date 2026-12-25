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
