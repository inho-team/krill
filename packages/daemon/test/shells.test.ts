import { expect, test } from 'vitest'
import { pickShell } from '../src/shells.js'

const pick = (...broken: string[]) => pickShell((file) => Promise.resolve(!broken.some((b) => file.endsWith(b))))
const UTF8 = '[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)'

test('실제로 실행되는 첫 셸을 고른다', async () => {
  expect((await pick()).file).toMatch(/pwsh\.exe$/)
  expect((await pick('pwsh.exe')).file).toMatch(/WindowsPowerShell\\v1\.0\\powershell\.exe$/)
  const cmd = await pick('pwsh.exe', 'powershell.exe')
  expect(cmd.file).toMatch(/cmd\.exe$/)
  expect(cmd.args).toEqual(['/k', 'chcp 65001>nul'])
})

test('PowerShell은 프로필을 읽은 뒤 UTF-8로 바꾼다', async () => {
  for (const shell of [await pick(), await pick('pwsh.exe')]) {
    expect(shell.args).toEqual(['-NoLogo', '-NoExit', '-Command', UTF8])
  }
})
