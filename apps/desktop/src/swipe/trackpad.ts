import { createRequire } from 'node:module'

export type TrackpadPhase = 'begin' | 'lift' | 'cancel'

const listeners = new Set<(phase: TrackpadPhase) => void>()
let ready = false

/** 트랙패드를 지켜보기 시작한다. 앱에 한 번만 부른다. 못 하면 스와이프만 꺼진다. */
export function watchTrackpad(file: string): void {
  if (process.platform !== 'darwin' || ready) return
  try {
    const addon = createRequire(import.meta.url)(file) as { start(cb: (phase: string) => void): boolean }
    ready = addon.start((phase) => tellTrackpad(phase as TrackpadPhase))
    if (!ready) throw new Error('이벤트를 받을 수 없다')
  } catch (e) {
    console.error('[pitter] 트랙패드의 손짓을 읽지 못해 쓸어넘기기를 끈다', e)
  }
}

export const tellTrackpad = (phase: TrackpadPhase) => listeners.forEach((f) => f(phase))

/** 지켜볼 수 없으면 undefined. */
export function onTrackpad(f: (phase: TrackpadPhase) => void): (() => void) | undefined {
  if (!ready) return
  listeners.add(f)
  return () => listeners.delete(f)
}
