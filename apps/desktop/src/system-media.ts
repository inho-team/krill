import { systemPreferences } from 'electron'

const KINDS: Record<string, 'camera' | 'microphone'> = { camera: 'camera', microphone: 'microphone' }

/** macOS grants the camera and microphone per app. The system asks the first time and does not ask again after a denial. */
export const systemMedia = {
  has: (kind: string) =>
    process.platform !== 'darwin' || !KINDS[kind] || systemPreferences.getMediaAccessStatus(KINDS[kind]) === 'granted',
  ask: async (kind: string) =>
    process.platform !== 'darwin' || !KINDS[kind] || (await systemPreferences.askForMediaAccess(KINDS[kind])),
}
