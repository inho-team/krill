import { expect, test, vi } from 'vitest'
import { dictate, toBase64Pcm } from '../src/voice/dictation.js'
import { fakeClient } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
/** A fake microphone. Hands over the remaining sound on stop. */
function mic(tail = 0) {
  let feed: (s: Float32Array) => void = () => undefined
  const state = { stopped: 0 }
  return {
    state,
    say: (n: number) => feed(new Float32Array(n)),
    record: async (on: (s: Float32Array) => void) => {
      feed = on
      return {
        stop: async () => {
          state.stopped++
          if (tail) on(new Float32Array(tail))
        },
      }
    },
  }
}
const seconds = (b64: string) => atob(b64).length / 2 / 16_000

test('sends speech in order from before the device was ready, up to the remaining sound at the end', async () => {
  const { speech } = fakeClient()
  const sent: [number, number][] = []
  let begin: () => void = () => undefined
  speech.start = () => new Promise<void>((r) => (begin = r))
  speech.chunk = async (_h, a) => {
    sent.push([a.seq, seconds(a.audio)])
    return { text: `text${a.seq}` }
  }
  speech.finish = async () => ({ text: ' heard it all ' })
  const m = mic(1600)
  const heard: string[] = []
  const starting = dictate({
    speech,
    hostId: 'h',
    record: m.record,
    heard: (t) => heard.push(t),
    stopped: () => undefined,
  })
  await flush()
  m.say(16_000 * 6)
  await flush()
  expect(sent).toEqual([])
  begin()
  const d = await starting
  await flush()
  m.say(1600)
  await flush()
  // 5 seconds is the limit, so it is sent in parts, and sound under 0.5 seconds is accumulated.
  expect(sent).toEqual([
    [0, 5],
    [1, 1],
  ])
  expect(await d.finish()).toBe('heard it all')
  expect(sent[2]).toEqual([2, 0.2])
  expect(heard).toEqual(['text0', 'text1', 'text2'])
  expect(m.state.stopped).toBe(1)
})

test('releases the microphone when it cannot start', async () => {
  const { speech } = fakeClient()
  speech.start = async () => {
    throw new Error('no model')
  }
  const m = mic()
  const go = dictate({ speech, hostId: 'h', record: m.record, heard: () => undefined, stopped: () => undefined })
  await expect(go).rejects.toThrow('no model')
  expect(m.state.stopped).toBe(1)
})

test('reports a cut in the middle and gives that error at the end', async () => {
  const fake = fakeClient()
  fake.speech.chunk = async () => {
    throw new Error('cut off')
  }
  const m = mic()
  const stopped: unknown[] = []
  const d = await dictate({
    speech: fake.speech,
    hostId: 'h',
    record: m.record,
    heard: () => undefined,
    stopped: (e) => stopped.push(e),
  })
  m.say(8000)
  await flush()
  m.say(8000)
  await flush()
  expect(stopped).toHaveLength(1)
  await expect(d.finish()).rejects.toThrow('cut off')
  expect(fake.speechCalls).toEqual(['start', 'cancel'])
})

test('sends sound as 16-bit integers and clips values that overflow', () => {
  const raw = atob(toBase64Pcm(new Float32Array([0, 1, -1, 2])))
  const view = new DataView(Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer)
  expect([0, 2, 4, 6].map((i) => view.getInt16(i, true))).toEqual([0, 32767, -32767, 32767])
})

test('stopping on silence runs even when input stops, and cancelling clears the timer', async () => {
  const { speech } = fakeClient()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const stopped = vi.fn()
    const start = () =>
      dictate({ speech, hostId: 'h', record: mic().record, heard: () => undefined, stopped, silence: 30 })
    const d = await start()
    vi.advanceTimersByTime(29999)
    expect(stopped).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(stopped).toHaveBeenCalledOnce()
    d.cancel()
    ;(await start()).cancel()
    vi.advanceTimersByTime(30000)
    expect(stopped).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
