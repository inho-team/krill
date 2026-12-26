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
])('on %s, %s is blocked', (platform, id) => {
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
])('on %s, %s is not blocked', (platform, id) => expect(blockedApp(id, platform)).toBeUndefined())

test('recognizes browsers', () => {
  for (const id of ['com.google.Chrome', 'com.apple.Safari', 'msedge', 'company.thebrowser.Browser', 'firefox'])
    expect(isBrowser(id)).toBe(true)
  // An installed web app runs inside the browser too.
  expect(isBrowser('com.google.Chrome.app.abcdef')).toBe(true)
  expect(isBrowser('com.apple.TextEdit')).toBe(false)
})

test('an app that is not running is named only by its bundle ID on macOS and its executable path on Windows', () => {
  expect(appToLaunch('com.apple.TextEdit', 'darwin')).toEqual({ id: 'com.apple.TextEdit', name: 'com.apple.TextEdit' })
  expect(appToLaunch('TextEdit', 'darwin')).toBeUndefined()
  expect(appToLaunch('/Applications/X.app', 'darwin')).toBeUndefined()
  expect(appToLaunch('C:\\Windows\\notepad.exe', 'win32')).toEqual({ id: 'notepad', name: 'notepad' })
  expect(appToLaunch('notepad', 'win32')).toBeUndefined()
  expect(appToLaunch('C:\\x\\run.bat', 'win32')).toBeUndefined()
  expect(appToLaunch('\\\\server\\x.exe', 'win32')).toBeUndefined()
})
