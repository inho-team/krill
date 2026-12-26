import { describe, expect, test } from 'vitest'
import { DEFAULT_SETTINGS, mergeSettings, readStoredSettings, SettingsPatch, SKINS } from '../src/index.js'

describe('settings', () => {
  test('a device without a link setting shows the menu, and the choice survives changes to other settings', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, {}).terminalLinkClickBehavior).toBe('actions')
    const value = mergeSettings(DEFAULT_SETTINGS, SettingsPatch.parse({ terminalLinkClickBehavior: 'none' }))
    expect(mergeSettings(value, { theme: 'light' }).terminalLinkClickBehavior).toBe('none')
    expect(SettingsPatch.safeParse({ terminalLinkClickBehavior: 'invalid' }).success).toBe(false)
  })

  test('reads earlier chat options and prefers the new key if present', () => {
    const old = { promptSuggestions: true, markNewMessages: false }
    expect(mergeSettings(DEFAULT_SETTINGS, old)).toMatchObject({
      nativeChatPromptSuggestions: true,
      nativeChatMarkNewMessages: false,
    })
    expect(
      mergeSettings(DEFAULT_SETTINGS, { ...old, nativeChatPromptSuggestions: false, nativeChatMarkNewMessages: true }),
    ).toMatchObject({ nativeChatPromptSuggestions: false, nativeChatMarkNewMessages: true })
  })

  test('defaults', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('dark')
    expect(DEFAULT_SETTINGS.skin).toBe('pitter')
    expect(DEFAULT_SETTINGS.terminalSize).toBe(14)
    expect(DEFAULT_SETTINGS.notify).toEqual({
      needsYou: true,
      workDone: true,
      inbox: true,
      pushPr: false,
      bell: false,
      dnd: false,
    })
    expect(DEFAULT_SETTINGS.usage).toEqual({ alert80: true, handoff: true, stopAt50: false })
  })

  test('accepts a partial PATCH and rejects wrong values', () => {
    expect(SettingsPatch.safeParse({ theme: 'light' }).success).toBe(true)
    expect(SettingsPatch.safeParse({ notify: { dnd: true } }).success).toBe(true)
    expect(SettingsPatch.safeParse({ skin: 'blue', terminalSize: 14 }).success).toBe(true)
    expect(SettingsPatch.safeParse({ theme: 'blue' }).success).toBe(false)
    expect(SettingsPatch.safeParse({ extra: 1 }).success).toBe(false)
    expect(SettingsPatch.safeParse({ notify: { other: true } }).success).toBe(false)
    expect(SettingsPatch.safeParse({ skin: '#000000' }).success).toBe(false)
  })

  test('mergeSettings overwrites only valid values and leaves the rest', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { theme: 'light', notify: { dnd: true }, skin: '#000', junk: 1 })
    expect(s.theme).toBe('light')
    expect(s.notify).toEqual({ ...DEFAULT_SETTINGS.notify, dnd: true })
    expect(s.skin).toBe(DEFAULT_SETTINGS.skin)
    expect(s.usage).toEqual(DEFAULT_SETTINGS.usage)
    expect(s).not.toHaveProperty('junk')
    expect(mergeSettings(DEFAULT_SETTINGS, null)).toEqual(DEFAULT_SETTINGS)
  })
})

test('fills in input defaults for earlier settings and validates terminal ranges', () => {
  expect(mergeSettings(DEFAULT_SETTINGS, { theme: 'light' })).toMatchObject({
    cursorStyle: 'block',
    cursorBlink: true,
    scrollback: 5000,
  })
  for (const invalid of [{ scrollback: -1 }, { cursorStyle: 'line' }, { cursorBlink: 1 }]) {
    expect(SettingsPatch.safeParse(invalid).success).toBe(false)
  }
})

test('keeps chosen values of every display and input option and ignores individual invalid values', async () => {
  const { PREFERENCE_OPTIONS, preferenceKeys } = await import('../src/index.js')
  for (const key of preferenceKeys) {
    const options = PREFERENCE_OPTIONS[key]
    expect(DEFAULT_SETTINGS[key]).toBe(options[0])
    for (const value of options) {
      const patch = SettingsPatch.parse({ [key]: value })
      expect(mergeSettings(DEFAULT_SETTINGS, patch)[key]).toBe(value)
    }
    expect(SettingsPatch.safeParse({ [key]: 'invalid' }).success).toBe(false)
    expect(mergeSettings(DEFAULT_SETTINGS, { [key]: 'invalid', theme: 'light' })).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'light',
    })
  }
})

test('terminal colors store only allowed names and 6-digit color codes, kept apart from light mode', () => {
  const dark = { foreground: '#ffeedd', red: '#990000' }
  const light = { cursor: '#123456' }
  const saved = mergeSettings(DEFAULT_SETTINGS, { terminalColorOverrides: dark, terminalColorOverridesLight: light })
  expect(mergeSettings(saved, { terminalColorOverrides: {} })).toMatchObject({
    terminalColorOverrides: {},
    terminalColorOverridesLight: light,
  })
  for (const invalid of [
    { foreground: 'url(test)' },
    { cursor: '#aaa' },
    { unknown: '#ffffff' },
    { constructor: '#112233' },
  ]) {
    expect(SettingsPatch.safeParse({ terminalColorOverrides: invalid }).success).toBe(false)
  }
  expect(SettingsPatch.safeParse({ terminalCursorOpacity: 101 }).success).toBe(false)
  expect(SettingsPatch.safeParse({ terminalDividerColorDark: 'var(--line)' }).success).toBe(false)
})
test('validates the typed scrollback range and the separator characters', () => {
  for (const scrollback of [1000, 12345, 25000, 50000])
    expect(SettingsPatch.safeParse({ scrollback }).success).toBe(true)
  for (const scrollback of [999, 1000.1, 50001]) expect(SettingsPatch.safeParse({ scrollback }).success).toBe(false)
  expect(mergeSettings(DEFAULT_SETTINGS, { terminalWordSeparator: ' |/' }).terminalWordSeparator).toBe(' |/')
  for (const terminalWordSeparator of ['', '1\n2', 'x'.repeat(257)])
    expect(SettingsPatch.safeParse({ terminalWordSeparator }).success).toBe(false)
})
test('restores sidebar color, strength, tab order and rail display independently', () => {
  expect(mergeSettings(DEFAULT_SETTINGS, {})).toMatchObject({
    leftSidebarAppearanceMode: 'default',
    leftSidebarTintOpacity: 0.08,
    leftSidebarTintColor: '#18181b',
    ctrlTabOrderMode: 'mru',
    appRailAutoHide: false,
  })
  const next = {
    leftSidebarAppearanceMode: 'tinted',
    leftSidebarTintOpacity: 0.35,
    leftSidebarTintColor: '#123abc',
    ctrlTabOrderMode: 'sequential',
    appRailAutoHide: true,
  }
  expect(SettingsPatch.parse(next)).toEqual(next)
  expect(mergeSettings(DEFAULT_SETTINGS, next)).toMatchObject(next)
  for (const bad of [
    { leftSidebarTintOpacity: 0.351 },
    { leftSidebarTintOpacity: -0.1 },
    { leftSidebarTintColor: 'red' },
    { ctrlTabOrderMode: 'next' },
    { appRailAutoHide: 'false' },
  ]) {
    expect(SettingsPatch.safeParse(bad).success).toBe(false)
    expect(mergeSettings(DEFAULT_SETTINGS, bad)).toEqual(DEFAULT_SETTINGS)
  }
})

test('applies Enter and the queue to earlier settings and rejects wrong keys', () => {
  expect(mergeSettings(DEFAULT_SETTINGS, {})).toMatchObject({
    chatSendShortcut: 'enter',
    chatQueueFollowUps: true,
    nativeChatPromptSuggestions: true,
  })
  const choice = { chatSendShortcut: 'mod-enter', chatQueueFollowUps: false }
  const saved = mergeSettings(DEFAULT_SETTINGS, SettingsPatch.parse(choice))
  expect(mergeSettings(saved, { chatSendShortcut: 'invalid', theme: 'light' })).toMatchObject(choice)
  expect(SettingsPatch.safeParse({ chatSendShortcut: 'alt-enter' }).success).toBe(false)
})

test('settings from before skins are read with the default skin, and an old separately chosen accent color is dropped', () => {
  const old = { theme: 'light', terminalSize: 16 }
  const read = readStoredSettings({ ...old, accent: '#8FB4FF' })
  expect(read).toEqual({ ...DEFAULT_SETTINGS, ...old })
  expect(readStoredSettings({ ...old, skin: 'blue', accent: '#E8B86B' })).toEqual({
    ...DEFAULT_SETTINGS,
    ...old,
    skin: 'blue',
  })
  expect(readStoredSettings(null)).toEqual(DEFAULT_SETTINGS)
})

test('only skins in the table can be chosen', () => {
  for (const skin of SKINS) expect(mergeSettings(DEFAULT_SETTINGS, SettingsPatch.parse({ skin })).skin).toBe(skin)
  expect(SettingsPatch.safeParse({ skin: 'neon' }).success).toBe(false)
  expect(mergeSettings(DEFAULT_SETTINGS, { skin: 'neon' }).skin).toBe('pitter')
})

test('keeps the theme and other settings when reading an earlier skin', () => {
  for (const [old, skin] of Object.entries({ graphite: 'black', plum: 'purple', sea: 'blue', forest: 'pitter' })) {
    expect(readStoredSettings({ skin: old, theme: 'light', terminalSize: 16 })).toMatchObject({
      skin,
      theme: 'light',
      terminalSize: 16,
    })
  }
})
