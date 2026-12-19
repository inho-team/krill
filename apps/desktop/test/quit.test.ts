import { _electron as electron } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))

test('창이 열린 채 끝내도 앱이 꺼진다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-quit-test-'))
  const app = await electron.launch({
    args: [main],
    env: { ...process.env, KRILL_USER_DATA: dir, KRILL_TEST_HIDDEN: '1' },
  })
  const proc = app.process()
  try {
    await (await app.firstWindow()).waitForSelector('header')
    const exited = new Promise<string>((r) => proc.once('exit', () => r('꺼짐')))
    void app.evaluate(({ app: a }) => a.quit()).catch(() => {})
    expect(await Promise.race([exited, new Promise((r) => setTimeout(r, 5000, '멈춤'))])).toBe('꺼짐')
  } finally {
    if (proc.exitCode === null) proc.kill('SIGKILL')
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})
