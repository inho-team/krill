import { silenceMonitor } from '@pitter/orca-client/dictation'
import { DICTATION_RATE } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import type { Record } from './recorder.js'

/** Every request connects to the device anew, so sound is sent in 0.5-second batches. When behind, up to 5 seconds (orca's limit) goes at once. */
const MIN = DICTATION_RATE / 2
const MAX = DICTATION_RATE * 5

export function toBase64Pcm(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2)
  const view = new DataView(bytes.buffer)
  samples.forEach((s, i) => view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true))
  let raw = ''
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(raw)
}

export type Dictation = {
  /** Sends the remaining sound and returns the dictated text. */
  finish(): Promise<string>
  /** Discards what was heard. */
  cancel(): void
}

/**
 * One dictation. Turns on the microphone first so the start of speech is not missed, and buffers sound until the device is ready.
 * heard: the text heard so far. stopped: the device can take no more (no error) or it failed.
 */
export async function dictate(o: {
  speech: PitterClient['speech']
  hostId: string
  worktreeId?: string | undefined
  signal?: AbortSignal
  silence?: number | null
  record: Record
  heard(text: string): void
  stopped(error?: unknown): void
}): Promise<Dictation> {
  const { speech, hostId } = o
  const id = crypto.randomUUID()
  let queue: Float32Array[] = []
  let size = 0
  let seq = 0
  let over = false
  let failure: { error: unknown } | undefined
  let pumping: Promise<void> | undefined

  const take = (): Float32Array => {
    const all = new Float32Array(size)
    let at = 0
    for (const q of queue) {
      all.set(q, at)
      at += q.length
    }
    const rest = all.subarray(MAX)
    queue = rest.length ? [rest] : []
    size = rest.length
    return all.subarray(0, MAX)
  }
  const pump = async (min: number) => {
    while (!over && size >= min) {
      const r = await speech.chunk(hostId, { id, seq: seq++, audio: toBase64Pcm(take()) })
      if (over) return
      if (r.text !== undefined) o.heard(r.text)
      if (r.full) {
        over = true
        o.stopped()
      }
    }
  }
  const run = () => {
    if (pumping || over || failure || !ready) return
    pumping = pump(MIN)
      .catch((error: unknown) => {
        if (over) return
        failure = { error }
        o.stopped(error)
      })
      .finally(() => {
        pumping = undefined
        if (size >= MIN) run()
      })
  }

  let ready = false
  const meter = o.silence ? silenceMonitor(DICTATION_RATE) : undefined
  const recorder = await o.record((samples) => {
    if (over || failure || !samples.length) return
    meter?.feed(samples)
    queue.push(samples)
    size += samples.length
    run()
  })
  let stopping: Promise<void> | undefined
  const stop = () => (stopping ??= recorder.stop())
  const abort = () => {
    over = true
    queue = []
    void stop()
  }
  o.signal?.addEventListener('abort', abort, { once: true })
  try {
    o.signal?.throwIfAborted()
    await speech.start(hostId, { id, ...(o.worktreeId ? { worktreeId: o.worktreeId } : {}) })
    if (over) {
      void speech.cancel(hostId, id).catch(() => undefined)
      o.signal?.throwIfAborted()
    }
  } catch (e) {
    over = true
    await stop()
    throw e
  } finally {
    o.signal?.removeEventListener('abort', abort)
  }
  const unwatch = o.silence ? meter?.watch(o.silence, () => o.stopped()) : undefined
  ready = true
  run()

  return {
    finish: async () => {
      unwatch?.()
      await stop()
      while (pumping) await pumping
      if (failure) {
        void speech.cancel(hostId, id).catch(() => undefined)
        throw failure.error
      }
      await pump(1)
      return (await speech.finish(hostId, id)).text.trim()
    },
    cancel: () => {
      over = true
      unwatch?.()
      void stop()
      void speech.cancel(hostId, id).catch(() => undefined)
    },
  }
}
