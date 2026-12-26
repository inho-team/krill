import { describe, expect, test } from 'vitest'
import { ACCENTS, DEFAULT_SETTINGS, mergeSettings, readStoredSettings, SettingsPatch, SKINS } from '../src/index.js'

describe('설정', () => {
  test('링크 설정이 없는 기기는 메뉴를 띄우고 다른 설정을 바꿔도 선택을 보존한다', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, {}).terminalLinkClickBehavior).toBe('actions')
    const value = mergeSettings(DEFAULT_SETTINGS, SettingsPatch.parse({ terminalLinkClickBehavior: 'none' }))
    expect(mergeSettings(value, { theme: 'light' }).terminalLinkClickBehavior).toBe('none')
    expect(SettingsPatch.safeParse({ terminalLinkClickBehavior: 'invalid' }).success).toBe(false)
  })

  test('이전 채팅 옵션을 읽고 새 키가 있으면 우선한다', () => {
    const old = { promptSuggestions: true, markNewMessages: false }
    expect(mergeSettings(DEFAULT_SETTINGS, old)).toMatchObject({
      nativeChatPromptSuggestions: true,
      nativeChatMarkNewMessages: false,
    })
    expect(
      mergeSettings(DEFAULT_SETTINGS, { ...old, nativeChatPromptSuggestions: false, nativeChatMarkNewMessages: true }),
    ).toMatchObject({ nativeChatPromptSuggestions: false, nativeChatMarkNewMessages: true })
  })

  test('기본값', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('dark')
    expect(DEFAULT_SETTINGS.skin).toBe('pitter')
    expect(DEFAULT_SETTINGS.accent).toBe('skin')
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

  test('부분 PATCH를 받고 틀린 값은 거절한다', () => {
    expect(SettingsPatch.safeParse({ theme: 'light' }).success).toBe(true)
    expect(SettingsPatch.safeParse({ notify: { dnd: true } }).success).toBe(true)
    expect(SettingsPatch.safeParse({ accent: '#8FB4FF', terminalSize: 14 }).success).toBe(true)
    expect(SettingsPatch.safeParse({ theme: 'blue' }).success).toBe(false)
    expect(SettingsPatch.safeParse({ extra: 1 }).success).toBe(false)
    expect(SettingsPatch.safeParse({ notify: { other: true } }).success).toBe(false)
    expect(SettingsPatch.safeParse({ accent: '#000000' }).success).toBe(false)
  })

  test('mergeSettings는 맞는 값만 덮고 나머지는 그대로 둔다', () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { theme: 'light', notify: { dnd: true }, accent: '#000', junk: 1 })
    expect(s.theme).toBe('light')
    expect(s.notify).toEqual({ ...DEFAULT_SETTINGS.notify, dnd: true })
    expect(s.accent).toBe(DEFAULT_SETTINGS.accent)
    expect(s.usage).toEqual(DEFAULT_SETTINGS.usage)
    expect(s).not.toHaveProperty('junk')
    expect(mergeSettings(DEFAULT_SETTINGS, null)).toEqual(DEFAULT_SETTINGS)
  })
})

test('이전 설정에 입력 기본값을 채우고 터미널 범위를 검증한다', () => {
  expect(mergeSettings(DEFAULT_SETTINGS, { theme: 'light' })).toMatchObject({
    cursorStyle: 'block',
    cursorBlink: true,
    scrollback: 5000,
  })
  for (const invalid of [{ scrollback: -1 }, { cursorStyle: 'line' }, { cursorBlink: 1 }]) {
    expect(SettingsPatch.safeParse(invalid).success).toBe(false)
  }
})

test('모든 표시·입력 옵션의 선택값을 보존하고 잘못된 개별 값은 무시한다', async () => {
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

test('터미널 색상은 허용한 이름과 6자리 색상 코드만 저장하고 밝은 모드와 분리한다', () => {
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
test('스크롤 기록 직접 입력 범위와 구분 문자를 검증한다', () => {
  for (const scrollback of [1000, 12345, 25000, 50000])
    expect(SettingsPatch.safeParse({ scrollback }).success).toBe(true)
  for (const scrollback of [999, 1000.1, 50001]) expect(SettingsPatch.safeParse({ scrollback }).success).toBe(false)
  expect(mergeSettings(DEFAULT_SETTINGS, { terminalWordSeparator: ' |/' }).terminalWordSeparator).toBe(' |/')
  for (const terminalWordSeparator of ['', '1\n2', 'x'.repeat(257)])
    expect(SettingsPatch.safeParse({ terminalWordSeparator }).success).toBe(false)
})
test('사이드바 색상, 강도, 탭 순서와 레일 표시를 독립적으로 복원한다', () => {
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

test('이전 설정에는 Enter와 대기열을 적용하며 잘못된 키를 거절한다', () => {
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

test('스킨이 없던 설정은 기본 스킨으로 읽고, 직접 고른 것이 분명한 강조색만 남긴다', () => {
  const old = { theme: 'light', terminalSize: 16 }
  expect(readStoredSettings({ ...old, accent: '#8FB4FF' })).toMatchObject({ ...old, skin: 'pitter', accent: '#8FB4FF' })
  // 옛 기본값이라 골랐는지 알 수 없다.
  expect(readStoredSettings({ ...old, accent: ACCENTS[0] })).toMatchObject({ ...old, skin: 'pitter', accent: 'skin' })
  expect(readStoredSettings(null)).toEqual(DEFAULT_SETTINGS)
})

test('강조색을 고르면 스킨을 바꿔도 남고 스킨의 색으로 되돌릴 수 있다', () => {
  const gold = mergeSettings(DEFAULT_SETTINGS, SettingsPatch.parse({ accent: ACCENTS[0] }))
  // 새로 고른 금색은 저장한 뒤 다시 읽어도 남는다.
  expect(readStoredSettings(JSON.parse(JSON.stringify(gold))).accent).toBe(ACCENTS[0])
  for (const skin of SKINS)
    expect(mergeSettings(gold, SettingsPatch.parse({ skin }))).toMatchObject({ skin, accent: ACCENTS[0] })
  expect(mergeSettings(gold, SettingsPatch.parse({ accent: 'skin' })).accent).toBe('skin')
  expect(SettingsPatch.safeParse({ skin: 'neon' }).success).toBe(false)
  expect(mergeSettings(DEFAULT_SETTINGS, { skin: 'neon' }).skin).toBe('pitter')
})

test('이전 스킨을 읽을 때 테마와 다른 설정을 유지한다', () => {
  for (const [old, skin] of Object.entries({ graphite: 'black', plum: 'purple', sea: 'blue', forest: 'pitter' })) {
    expect(readStoredSettings({ skin: old, theme: 'light', accent: '#8FB4FF' })).toMatchObject({
      skin,
      theme: 'light',
      accent: '#8FB4FF',
    })
  }
})
