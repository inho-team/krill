import { test, expect } from 'vitest'
import { ShellChoice } from '../src/terminal-shell.js'

test('the path and arguments of the default shell and the distribution are validated as separate fields', () => {
  for (const bad of [
    { shell: 'cmd.exe', wslDistro: 'Ubuntu' },
    { shell: 'wsl.exe', wslDistro: '--help' },
    { shell: 'wsl.exe', posix: { file: '/bin/zsh' } },
    { shell: null, posix: { file: 'relative' } },
    { shell: null, posix: { file: '/bin/zsh', args: ['one\ntwo'] } },
    { shell: null, posix: { file: '/bin/zsh', args: ['a\0'] } },
  ])
    expect(ShellChoice.safeParse(bad).success).toBe(false)
  expect(ShellChoice.parse({ shell: null, posix: { file: '/bin/zsh', args: [] } }).posix?.args).toEqual([])
})
