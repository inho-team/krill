import { describe, expect, test } from 'vitest'
import { ACCENTS, DEFAULT_SETTINGS, mergeSettings, SettingsPatch } from '../src/index.js'

describe('설정', () => {
  test('링크 설정이 없는 기기는 메뉴를 띄우고 다른 설정을 바꿔도 선택을 보존한다', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, {}).terminalLinkClickBehavior).toBe('actions')
    const value = mergeSettings(DEFAULT_SETTINGS, SettingsPatch.parse({ terminalLinkClickBehavior: 'none' }))
    expect(mergeSettings(value, { theme: 'light' }).terminalLinkClickBehavior).toBe('none')
    expect(SettingsPatch.safeParse({ terminalLinkClickBehavior: 'invalid' }).success).toBe(false)
  })

  test('기본값', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('dark')
    expect(DEFAULT_SETTINGS.accent).toBe(ACCENTS[0])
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

test('이전 설정에는 Enter와 대기열을 적용하며 잘못된 키를 거절한다', () => {
  expect(mergeSettings(DEFAULT_SETTINGS, {})).toMatchObject({ chatSendShortcut: 'enter', chatQueueFollowUps: true })
  const choice = { chatSendShortcut: 'mod-enter', chatQueueFollowUps: false }
  const saved = mergeSettings(DEFAULT_SETTINGS, SettingsPatch.parse(choice))
  expect(mergeSettings(saved, { chatSendShortcut: 'invalid', theme: 'light' })).toMatchObject(choice)
  expect(SettingsPatch.safeParse({ chatSendShortcut: 'alt-enter' }).success).toBe(false)
})
