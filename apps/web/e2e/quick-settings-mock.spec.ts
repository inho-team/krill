import { pickValue, select } from './pick.js'
import { expect, test } from '@playwright/test'
test('saves commands, reviews what will be sent in the current terminal, and verifies changes and deletion', async ({
  page,
}) => {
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
  await page.mouse.move(0, 0)
  await expect(d.getByRole('button', { name: 'Edit', exact: true })).toHaveCSS('opacity', '1')
  await pickValue(select(d, 'Target device'), 'mini')
  await expect(d.getByText('Location')).toHaveCount(0)
  await pickValue(select(d, 'Target device'), 'mac')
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
  await pickValue(select(d, 'Command type'), 'agent')
  await pickValue(select(d, 'Scope'), 'demo')
  await d.getByRole('textbox', { name: 'Agent prompt' }).fill('Review the changes')
  await d.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(d.getByText('Demo · Codex')).toBeVisible()
  await pickValue(select(d, 'Scope'), '')
  await expect(d.getByText('Location')).toHaveCount(0)
  await pickValue(select(d, 'Scope'), 'demo')
  await d.getByLabel('Search names and content').fill('review')
  await d.getByRole('button', { name: 'Delete', exact: true }).click()
  await d.getByRole('alert').getByRole('button', { name: 'Delete' }).click()
  await expect(d.getByText('Location')).toHaveCount(0)
})

async function installMic(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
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
}
test('reviews terminal dictation, edits or cancels it, and inserts automatically in this browser', async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener('pitter-mock-terminal-input', (event) => {
      const { hostId, terminalId, data } = (event as CustomEvent<{ hostId: string; terminalId: string; data: string }>)
        .detail
      const root = document.body.dataset
      root.target = hostId + '/' + terminalId
      root.sent = (root.sent ?? '') + data
    })
  })
  await installMic(page)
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
  await pickValue(select(settings, '녹음 방식'), 'toggle')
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
  await expect(draft).toHaveValue('Check the attached screen and fix the margins')
  await dialog.screenshot({ path: 'test-results/settings-ko-terminalVoice.png' })
  const body = page.locator('body')
  await expect(body).not.toHaveAttribute('data-sent')
  await draft.fill('a\u001bb')
  await expect(dialog.getByRole('button', { name: '터미널에 입력' })).toBeDisabled()
  await draft.fill('first line\nsecond line')
  await dialog.getByRole('button', { name: '터미널에 입력' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(body).toHaveAttribute('data-sent', 'first line second line')
  await expect(body).toHaveAttribute('data-target', 'mac/t1')
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()
  await open()
  await check.uncheck()
  await page.keyboard.press('Escape')
  await start()
  await dialog.getByRole('button', { name: '음성 입력 끝내기' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(body).toHaveAttribute('data-sent', 'first line second lineCheck the attached screen and fix the margins')
  await expect(page.locator('body')).toHaveAttribute('data-stopped', '3')
})

test('the microphone test tells playback from device recognition and releases the device on close', async ({
  page,
}) => {
  await installMic(page)
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  await d.getByRole('button', { name: '음성 받아쓰기', exact: true }).click()
  const box = d.locator('[data-setting=voiceTest]')
  const start = box.getByRole('button', { name: '마이크 테스트' })
  const audio = box.locator('audio')
  await start.click()
  await expect(box.getByRole('meter')).toBeVisible()
  await expect(audio).toBeVisible({ timeout: 13500 })
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(8)
  expect(await audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeLessThanOrEqual(10)
  await expect(box.getByText(/설정의 음성 받아쓰기/)).toBeVisible()
  await audio.evaluate((a: HTMLAudioElement) => a.play())
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0)
  await box.getByRole('button', { name: '녹음 지우기' }).click()
  await expect(audio).toHaveCount(0)
  await d.getByRole('button', { name: 'Whisper Tiny 이 모델 쓰기' }).click()
  await start.click()
  await expect(box.getByText(/[1-9]\.[0-9] \/ 10/)).toBeVisible()
  await box.getByRole('button', { name: '녹음 끝내기' }).click()
  await expect(box.locator('output')).toHaveCount(0)
  await box.getByRole('button', { name: 'Whisper Tiny 모델로 인식하기' }).click()
  await expect(box.locator('output')).toHaveText('Check the attached screen and fix the margins')
  await box.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await d.screenshot({ path: 'test-results/settings-ko-microphoneTest.png' })
  await start.click()
  await expect(box.getByRole('meter')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('body')).toHaveAttribute('data-stopped', '3')
})
