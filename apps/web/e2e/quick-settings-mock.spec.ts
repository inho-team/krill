import { expect, test } from '@playwright/test'
test('명령을 저장하고, 현재 터미널에서 보낼 내용을 확인하고, 변경과 삭제를 검증한다', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('[data-kind=terminal]').first().click()
  const settings = page.getByRole('button', { name: 'Settings', exact: true })
  const d = page.getByRole('dialog', { name: 'Settings' })
  async function open() {
    await settings.click()
    await d.getByRole('button', { name: 'Quick commands', exact: true }).click()
  }
  await open()
  await d.getByRole('button', { name: 'Add command' }).click()
  await d.getByLabel('Command name').fill('Location')
  await d.getByRole('textbox', { name: 'Terminal command' }).fill('pwd\n git status')
  await d.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(d.getByText('Location')).toBeVisible()
  await d.getByLabel('Target device').selectOption('mini')
  await expect(d.getByText('Location')).toHaveCount(0)
  await d.getByLabel('Target device').selectOption('mac')
  await expect(d.getByText('Location')).toBeVisible()
  await d.getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('.terminal-surface').first().hover()
  await page.getByLabel('Open terminal quick commands').first().click()
  const picker = page.getByRole('dialog', { name: 'Quick commands' })
  await picker.getByRole('button', { name: /Location/ }).click()
  await expect(picker.locator('pre')).toHaveText('pwd; git status')
  await picker.getByRole('button', { name: 'Insert into terminal' }).click()
  await expect(picker).toHaveCount(0)
  await open()
  await d.getByRole('button', { name: 'Edit', exact: true }).click()
  await d.getByRole('combobox', { name: 'Command type' }).selectOption('agent')
  await d.getByRole('combobox', { name: 'Scope' }).selectOption('demo')
  await d.getByRole('textbox', { name: 'Agent prompt' }).fill('Review the changes')
  await d.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(d.getByText('Demo · Codex')).toBeVisible()
  await d.getByRole('combobox', { name: 'Scope' }).selectOption('')
  await expect(d.getByText('Location')).toHaveCount(0)
  await d.getByRole('combobox', { name: 'Scope' }).selectOption('demo')
  await d.getByLabel('Search names and content').fill('review')
  await d.getByRole('button', { name: 'Delete', exact: true }).click()
  await d.getByRole('alert').getByRole('button', { name: 'Delete' }).click()
  await expect(d.getByText('Location')).toHaveCount(0)
})

test('터미널 받아쓰기를 검토하고 고치거나 취소하고 이 브라우저에서 자동으로 넣는다', async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener('pitter-mock-terminal-input', (event) => {
      const { hostId, terminalId, data } = (event as CustomEvent<{ hostId: string; terminalId: string; data: string }>)
        .detail
      const root = document.body.dataset
      root.target = hostId + '/' + terminalId
      root.sent = (root.sent ?? '') + data
    })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const audio = new AudioContext()
        const stream = audio.createMediaStreamDestination().stream
        const track = stream.getAudioTracks()[0]!
        const stop = track.stop.bind(track)
        track.stop = () => {
          stop()
          void audio.close()
          document.body.dataset.stopped = String(Number(document.body.dataset.stopped ?? 0) + 1)
        }
        return stream
      },
    })
  })
  await page.goto('/?mock=1&lang=ko')
  await page.locator('[data-kind=terminal]').first().click()
  const settings = page.getByRole('dialog', { name: '설정' })
  const open = async () => {
    await page.getByRole('button', { name: '설정', exact: true }).click()
    await settings.getByRole('button', { name: '음성 받아쓰기', exact: true }).click()
  }
  await open()
  const check = settings.getByLabel('터미널에 받아쓴 글을 넣기 전에 확인')
  await expect(check).toBeChecked()
  await settings.getByRole('button', { name: 'Whisper Tiny 이 모델 쓰기' }).click()
  await settings.getByLabel('녹음 방식').selectOption('toggle')
  await page.keyboard.press('Escape')
  const dialog = page.getByRole('dialog', { name: '터미널 받아쓰기' })
  const start = async () => {
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: '설정', exact: true }).hover()
    await page.locator('.terminal-surface').first().hover()
    await page.getByRole('button', { name: '터미널 받아쓰기' }).first().click()
    await dialog.getByRole('button', { name: '음성 입력', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '음성 입력 끝내기' })).toBeEnabled()
  }
  await start()
  await page.keyboard.press('Escape')
  await expect(page.locator('body')).toHaveAttribute('data-stopped', '1')
  await start()
  await dialog.getByRole('button', { name: '음성 입력 끝내기' }).click()
  const draft = dialog.getByLabel('받아쓴 글')
  await expect(draft).toHaveValue('첨부한 화면을 보고 여백을 고쳐 줘')
  await dialog.screenshot({ path: 'test-results/settings-ko-terminalVoice.png' })
  const body = page.locator('body')
  await expect(body).not.toHaveAttribute('data-sent')
  await draft.fill('a\u001bb')
  await expect(dialog.getByRole('button', { name: '터미널에 입력' })).toBeDisabled()
  await draft.fill('첫 줄\n둘째 줄')
  await dialog.getByRole('button', { name: '터미널에 입력' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(body).toHaveAttribute('data-sent', '첫 줄 둘째 줄')
  await expect(body).toHaveAttribute('data-target', 'mac/t1')
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()
  await open()
  await check.uncheck()
  await page.keyboard.press('Escape')
  await start()
  await dialog.getByRole('button', { name: '음성 입력 끝내기' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(body).toHaveAttribute('data-sent', '첫 줄 둘째 줄첨부한 화면을 보고 여백을 고쳐 줘')
  await expect(page.locator('body')).toHaveAttribute('data-stopped', '3')
})
