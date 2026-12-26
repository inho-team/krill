import { DEFAULT_SETTINGS, isSkin, type PitterSettings } from '@pitter/protocol'

/** 예시 화면의 설정. 화면 캡처가 주소로 스킨과 테마를 고른다. 모르는 값은 버린다. */
export function demoSettings(search: string): PitterSettings {
  const params = new URLSearchParams(search)
  const [skin, theme] = [params.get('skin'), params.get('theme')]
  return {
    ...DEFAULT_SETTINGS,
    ...(isSkin(skin) ? { skin } : {}),
    ...(theme === 'dark' || theme === 'light' ? { theme } : {}),
  }
}
