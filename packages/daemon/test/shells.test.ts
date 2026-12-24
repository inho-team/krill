import { expect, test } from 'vitest'
import { posixShells, launchProfile, pickShell, shellEnv, windowsShells } from '../src/shells.js'

const pick = (...broken: string[]) => pickShell((file) => Promise.resolve(!broken.some((b) => file.endsWith(b))))
const UTF8 = '[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)'

test('실제로 실행되는 첫 셸을 고른다', async () => {
  expect((await pick()).file).toMatch(/pwsh\.exe$/)
  expect((await pick('pwsh.exe')).file).toMatch(/WindowsPowerShell\\v1\.0\\powershell\.exe$/)
  const cmd = await pick('pwsh.exe', 'powershell.exe')
  expect(cmd.file).toMatch(/cmd\.exe$/)
  expect(cmd.args).toEqual(['/k', 'chcp 65001>nul'])
})

test('PowerShell은 프로필을 읽은 뒤 UTF-8로 바꾸고 프롬프트에 표시를 붙인다', async () => {
  for (const { args } of [await pick(), await pick('pwsh.exe')]) {
    expect(args.slice(0, -1)).toEqual(['-NoLogo', '-NoExit', '-Command'])
    expect(args.at(-1)!.startsWith(`${UTF8};`)).toBe(true)
    expect(args.at(-1)).toContain(']133;A')
    // 큰따옴표는 명령 줄을 거치며 사라질 수 있다.
    expect(args.at(-1)).not.toContain('"')
  }
})

test('Windows 셸의 PATH 끝에 등록되지 않은 도구 폴더를 더한다', () => {
  const home = 'C:\\Users\\u'
  const there = [`${home}\\.local\\bin`, `${home}\\.bun\\bin`]
  const env = { Path: `C:\\Windows;${home}\\.BUN\\bin\\`, USERPROFILE: home }
  const got = shellEnv(env, 'win32', (p) => there.includes(p))
  // 이미 있는 것은 대소문자와 끝 구분자가 달라도 다시 넣지 않고, 원래 순서는 그대로 둔다.
  expect(got).toEqual({ ...env, Path: `${env.Path};${home}\\.local\\bin`, TERM: 'xterm-256color' })
  expect(shellEnv({ Path: 'C:\\Windows' }, 'win32', () => true).Path).toBe('C:\\Windows')
  expect(shellEnv({ PATH: '/bin', HOME: '/h' }, 'darwin', () => true)).toEqual({
    PATH: '/bin',
    HOME: '/h',
    TERM: 'xterm-256color',
  })
})

test('셸 선택에는 설치 경로가 확인된 실행 파일만 보낸다', () => {
  const available = windowsShells(
    { SystemRoot: 'D:\\Windows', ProgramFiles: 'E:\\Programs' },
    (file) => !file.endsWith('wsl.exe'),
  )
  expect(available.get('cmd.exe')?.file).toBe('D:\\Windows\\System32\\cmd.exe')
  expect(available.get('git-bash')?.file).toBe('E:\\Programs\\Git\\bin\\bash.exe')
  expect(available.get('pwsh.exe')?.args).toContain('-NoExit')
  expect(available.has('wsl.exe')).toBe(false)
})

test('등록된 셸만 허용하고 공백이 있는 인수와 고정 셸을 보존한다', () => {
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
test('WSL 배포판은 wsl.exe에만 별도 인수로 넘기고 기본 프로필을 변경하지 않는다', () => {
  const profiles = windowsShells({}, () => true)
  expect(launchProfile({ windowsShell: 'wsl.exe', wslDistro: 'Ubuntu-24.04' }, profiles, [], undefined)?.args).toEqual([
    '--distribution',
    'Ubuntu-24.04',
  ])
  expect(profiles.get('wsl.exe')?.args).toEqual([])
  expect(() => launchProfile({ windowsShell: 'pwsh.exe', wslDistro: 'Ubuntu' }, profiles, [], undefined)).toThrow()
})
