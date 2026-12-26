import { expect, test } from 'vitest'
import { posixShells, launchProfile, pickShell, shellEnv, windowsShells } from '../src/shells.js'

const pick = (...broken: string[]) => pickShell((file) => Promise.resolve(!broken.some((b) => file.endsWith(b))))
const UTF8 = '[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)'

test('picks the first shell that actually runs', async () => {
  expect((await pick()).file).toMatch(/pwsh\.exe$/)
  expect((await pick('pwsh.exe')).file).toMatch(/WindowsPowerShell\\v1\.0\\powershell\.exe$/)
  const cmd = await pick('pwsh.exe', 'powershell.exe')
  expect(cmd.file).toMatch(/cmd\.exe$/)
  expect(cmd.args).toEqual(['/k', 'chcp 65001>nul'])
})

test('PowerShell switches to UTF-8 after loading the profile and adds a mark to the prompt', async () => {
  for (const { args } of [await pick(), await pick('pwsh.exe')]) {
    expect(args.slice(0, -1)).toEqual(['-NoLogo', '-NoExit', '-Command'])
    expect(args.at(-1)!.startsWith(`${UTF8};`)).toBe(true)
    expect(args.at(-1)).toContain(']133;A')
    // Double quotes can disappear on the way through the command line.
    expect(args.at(-1)).not.toContain('"')
  }
})

test('appends unregistered tool folders to the end of PATH for Windows shells', () => {
  const home = 'C:\\Users\\u'
  const there = [`${home}\\.local\\bin`, `${home}\\.bun\\bin`]
  const env = { Path: `C:\\Windows;${home}\\.BUN\\bin\\`, USERPROFILE: home }
  const got = shellEnv(env, 'win32', (p) => there.includes(p))
  // Folders already there are not added again even if letter case or a trailing separator differs, and the original order is kept.
  expect(got).toEqual({ ...env, Path: `${env.Path};${home}\\.local\\bin`, TERM: 'xterm-256color' })
  expect(shellEnv({ Path: 'C:\\Windows' }, 'win32', () => true).Path).toBe('C:\\Windows')
  expect(shellEnv({ PATH: '/bin', HOME: '/h' }, 'darwin', () => true)).toEqual({
    PATH: '/bin',
    HOME: '/h',
    TERM: 'xterm-256color',
  })
})

test('only executables with a verified install path are offered in the shell choice', () => {
  const available = windowsShells(
    { SystemRoot: 'D:\\Windows', ProgramFiles: 'E:\\Programs' },
    (file) => !file.endsWith('wsl.exe'),
  )
  expect(available.get('cmd.exe')?.file).toBe('D:\\Windows\\System32\\cmd.exe')
  expect(available.get('git-bash')?.file).toBe('E:\\Programs\\Git\\bin\\bash.exe')
  expect(available.get('pwsh.exe')?.args).toContain('-NoExit')
  expect(available.has('wsl.exe')).toBe(false)
})

test('allows only registered shells, and preserves arguments with spaces and the fixed shell', () => {
  const files = posixShells(
    '/bin/sh',
    '# shells\n/bin/bash # ok\n/bin/sh\nrelative\n/usr/bin/fish',
    (p) => p !== '/usr/bin/fish',
  )
  expect(files).toEqual(['/bin/sh', '/bin/bash'])
  const posix = { file: '/bin/bash', args: ['--rcfile', '/tmp/my profile'] }
  expect(launchProfile({ posix }, undefined, files, undefined)).toEqual(posix)
  expect(() => launchProfile({ posix }, undefined, [], undefined)).toThrow()
  expect(() => launchProfile({ posix }, undefined, files, posix)).toThrow()
  expect(() => launchProfile({ windowsShell: 'cmd.exe', posix }, undefined, files, undefined)).toThrow()
})
test('passes a WSL distribution as a separate argument to wsl.exe only, and does not change the default profile', () => {
  const profiles = windowsShells({}, () => true)
  expect(launchProfile({ windowsShell: 'wsl.exe', wslDistro: 'Ubuntu-24.04' }, profiles, [], undefined)?.args).toEqual([
    '--distribution',
    'Ubuntu-24.04',
  ])
  expect(profiles.get('wsl.exe')?.args).toEqual([])
  expect(() => launchProfile({ windowsShell: 'pwsh.exe', wslDistro: 'Ubuntu' }, profiles, [], undefined)).toThrow()
})
