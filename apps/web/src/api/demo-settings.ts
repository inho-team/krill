import { DEFAULT_SETTINGS, isSkin, type PitterSettings } from '@pitter/protocol'

/** Settings of the sample screen. Screen capture picks the skin and theme in the address. Unknown values are ignored. */
export function demoSettings(search: string): PitterSettings {
  const params = new URLSearchParams(search)
  const [skin, theme] = [params.get('skin'), params.get('theme')]
  return {
    ...DEFAULT_SETTINGS,
    ...(isSkin(skin) ? { skin } : {}),
    ...(theme === 'dark' || theme === 'light' ? { theme } : {}),
  }
}
