import { systemPreferences } from 'electron'

const KINDS: Record<string, 'camera' | 'microphone'> = { camera: 'camera', microphone: 'microphone' }

/** macOS는 앱마다 카메라와 마이크를 따로 허락받는다. 처음이면 시스템이 묻고, 거절한 뒤에는 묻지 않는다. */
export const systemMedia = {
  has: (kind: string) =>
    process.platform !== 'darwin' || !KINDS[kind] || systemPreferences.getMediaAccessStatus(KINDS[kind]) === 'granted',
  ask: async (kind: string) =>
    process.platform !== 'darwin' || !KINDS[kind] || (await systemPreferences.askForMediaAccess(KINDS[kind])),
}
