import { createRequire } from 'node:module'

export type TrackpadPhase = 'begin' | 'lift' | 'cancel'

const listeners = new Set<(phase: TrackpadPhase) => void>()
let ready = false

/** Starts watching the trackpad. Call once per app. If it fails, only swiping is off. */
export function watchTrackpad(file: string): void {
  if (process.platform !== 'darwin' || ready) return
  try {
    const addon = createRequire(import.meta.url)(file) as { start(cb: (phase: string) => void): boolean }
    ready = addon.start((phase) => tellTrackpad(phase as TrackpadPhase))
    if (!ready) throw new Error('Cannot receive events')
  } catch (e) {
    console.error('[pitter] Turning swiping off because trackpad gestures cannot be read', e)
  }
}

export const tellTrackpad = (phase: TrackpadPhase) => listeners.forEach((f) => f(phase))

/** undefined if it cannot be watched. */
export function onTrackpad(f: (phase: TrackpadPhase) => void): (() => void) | undefined {
  if (!ready) return
  listeners.add(f)
  return () => listeners.delete(f)
}
