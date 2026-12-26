import { _electron as electron } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SKIN_COLORS } from '@pitter/protocol'
import { expect, onTestFinished, test } from 'vitest'

const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))

test('고른 스킨은 앱을 다시 켜도 남고 창은 처음부터 그 색이다', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'pitter-skin-test-'))
  onTestFinished(() => rmSync(userData, { recursive: true, force: true, maxRetries: 5 }))
  const open = async () => {
    const app = await electron.launch({
      args: [main],
      env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
    })
    const win = await app.firstWindow()
    const ground = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor().toLowerCase())
    return { app, win, ground }
  }

  const first = await open()
  try {
    await first.win.waitForSelector('.titlebar-left', { timeout: 30_000 })
    expect(await first.ground()).toBe(SKIN_COLORS.pitter.dark.canvas)
    await first.win.keyboard.press(process.platform === 'darwin' ? 'Meta+Comma' : 'Control+Comma')
    await first.win.locator('[data-skin-option="purple"]').click()
    await expect.poll(() => first.win.evaluate(() => document.documentElement.dataset.skin)).toBe('purple')
    await expect.poll(first.ground).toBe(SKIN_COLORS.purple.dark.canvas)
  } finally {
    await first.app.close()
  }

  const second = await open()
  try {
    // 화면 코드가 돌기 전에도 창 바탕은 지난번 색이다.
    expect(await second.ground()).toBe(SKIN_COLORS.purple.dark.canvas)
    await second.win.waitForSelector('.titlebar-left', { timeout: 30_000 })
    expect(await second.win.evaluate(() => document.documentElement.dataset.skin)).toBe('purple')
    expect(await second.ground()).toBe(SKIN_COLORS.purple.dark.canvas)
  } finally {
    await second.app.close()
  }
}, 90_000)
