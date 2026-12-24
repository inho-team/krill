const key = 'pitter.voice.input.v1'
export const intervals = ['host', 'never', '30', '60', '120'] as const
export type InputPreferences = {
  terminalConfirmBeforeInsert: boolean
  deviceId: string
  label: string
  silence: (typeof intervals)[number]
}
const defaults: InputPreferences = { terminalConfirmBeforeInsert: true, deviceId: '', label: '', silence: 'host' }
export function inputPreferences(): InputPreferences {
  try {
    const p = JSON.parse(localStorage.getItem(key) ?? 'null') as InputPreferences | null
    if (p && typeof p.deviceId === 'string' && typeof p.label === 'string' && intervals.includes(p.silence))
      return { ...p, terminalConfirmBeforeInsert: p.terminalConfirmBeforeInsert !== false }
  } catch {
    /* 저장소를 사용할 수 없으면 기본 마이크를 쓴다. */
  }
  return defaults
}
export function saveInput(p: InputPreferences) {
  localStorage.setItem(key, JSON.stringify(p))
}
