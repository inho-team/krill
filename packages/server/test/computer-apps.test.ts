import { expect, test } from 'vitest'
import { appToLaunch, blockedApp, isBrowser } from '../src/computer/computer-apps.js'

test.each([
  ['darwin', 'dev.pitter.desktop'],
  ['darwin', 'dev.krill.desktop'],
  ['darwin', 'com.stablyai.orca'],
  ['darwin', 'com.stablyai.orca.dev'],
  ['darwin', 'com.1password.1password'],
  ['darwin', 'com.apple.Passwords'],
  ['darwin', 'com.apple.keychainaccess'],
  ['darwin', 'org.keepassxc.keepassxc'],
  ['darwin', 'com.apple.systempreferences'],
  ['darwin', 'com.apple.SecurityAgent'],
  ['darwin', 'com.apple.Terminal'],
  ['darwin', 'com.googlecode.iterm2'],
  ['darwin', 'com.mitchellh.ghostty'],
  ['darwin', 'dev.warp.Warp-Stable'],
  ['win32', 'krill'],
  ['win32', 'krill-screen'],
  ['win32', 'Orca'],
  ['win32', '1Password'],
  ['win32', 'KeePassXC'],
  ['win32', 'SystemSettings'],
  ['win32', 'WindowsTerminal'],
  ['win32', 'pwsh'],
  ['win32', 'ApplicationFrameHost'],
])('%s의 %s는 막는다', (platform, id) => {
  expect(blockedApp(id, platform)).toBeTruthy()
  expect(blockedApp(id.toUpperCase(), platform)).toBeTruthy()
})

test.each([
  ['darwin', 'com.apple.TextEdit'],
  ['darwin', 'com.apple.Safari'],
  ['darwin', 'com.example.orca'],
  ['win32', 'explorer'],
  ['win32', 'Notepad'],
  ['win32', 'krillin'],
])('%s의 %s는 막지 않는다', (platform, id) => expect(blockedApp(id, platform)).toBeUndefined())

test('브라우저를 알아본다', () => {
  for (const id of ['com.google.Chrome', 'com.apple.Safari', 'msedge', 'company.thebrowser.Browser', 'firefox'])
    expect(isBrowser(id)).toBe(true)
  // 설치한 웹 앱도 브라우저 안에서 돈다.
  expect(isBrowser('com.google.Chrome.app.abcdef')).toBe(true)
  expect(isBrowser('com.apple.TextEdit')).toBe(false)
})

test('꺼진 앱은 macOS의 번들 ID, Windows의 실행 파일 경로로만 가리킨다', () => {
  expect(appToLaunch('com.apple.TextEdit', 'darwin')).toEqual({ id: 'com.apple.TextEdit', name: 'com.apple.TextEdit' })
  expect(appToLaunch('TextEdit', 'darwin')).toBeUndefined()
  expect(appToLaunch('/Applications/X.app', 'darwin')).toBeUndefined()
  expect(appToLaunch('C:\\Windows\\notepad.exe', 'win32')).toEqual({ id: 'notepad', name: 'notepad' })
  expect(appToLaunch('notepad', 'win32')).toBeUndefined()
  expect(appToLaunch('C:\\x\\run.bat', 'win32')).toBeUndefined()
  expect(appToLaunch('\\\\server\\x.exe', 'win32')).toBeUndefined()
})
