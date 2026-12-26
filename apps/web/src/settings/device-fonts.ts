import { DEFAULT_SETTINGS, mergeSettings, type PitterSettings, type SettingsPatch } from '@pitter/protocol'
import { useSyncExternalStore } from 'react'

export const fontKeys = [
  'appFontFamily',
  'appFontSize',
  'codeFontSmoothing',
  'terminalFont',
  'terminalSize',
  'terminalFontWeight',
  'terminalFontWeightBold',
  'terminalLigatures',
  'terminalLineHeight',
  'nativeChatFontFamily',
  'nativeChatFontSize',
  'nativeChatCodeFontSize',
  'nativeChatMatchTerminalInterface',
  'nativeChatLineHeight',
  'editorFontFamily',
  'editorFontSize',
  'editorFontWeight',
  'editorLineHeight',
  'editorLigatures',
] as const satisfies readonly (keyof PitterSettings)[]
export type DeviceFonts = Pick<PitterSettings, (typeof fontKeys)[number]>
export function pickFonts(settings: PitterSettings): DeviceFonts {
  return Object.fromEntries(fontKeys.map((k) => [k, settings[k]])) as DeviceFonts
}
const storageKey = 'pitter.device-fonts.v1'
const changed = 'pitter-fonts-changed'
function read() {
  try {
    return localStorage.getItem(storageKey)
  } catch {
    return null
  }
}
export function decodeFonts(raw: string | null) {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return pickFonts(mergeSettings(DEFAULT_SETTINGS, parsed))
  } catch {
    return null
  }
}
function subscribe(listener: () => void) {
  window.addEventListener(changed, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(changed, listener)
    window.removeEventListener('storage', listener)
  }
}
export function useDeviceFonts() {
  return useSyncExternalStore(subscribe, read, () => null)
}
export function storeFonts(fonts: DeviceFonts | null) {
  if (fonts) localStorage.setItem(storageKey, JSON.stringify(fonts))
  else localStorage.removeItem(storageKey)
  window.dispatchEvent(new Event(changed))
}
// Keeps the chosen scope even when one save mixes fonts with other settings.
export function routeFontPatch(p: SettingsPatch) {
  if (!fontKeys.some((k) => k in p)) return p
  const fonts = decodeFonts(localStorage.getItem(storageKey))
  if (!fonts) return p
  const shared = { ...p }
  for (const key of fontKeys) delete shared[key]
  storeFonts(pickFonts(mergeSettings({ ...DEFAULT_SETTINGS, ...fonts }, p)))
  return shared
}
