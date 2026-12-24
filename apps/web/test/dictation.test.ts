import { expect, test, vi } from 'vitest'
import { dictate, toBase64Pcm } from '../src/voice/dictation.js'
import { fakeClient } from './fake-client.js'

const flush = () => new Promise((r) => setTimeout(r, 0))
/** 마이크 흉내. stop 때 남은 소리를 넘긴다. */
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

test('기기가 준비되기 전의 말부터 순서대로 보내고, 끝낼 때 남은 소리까지 보낸다', async () => {
  const { speech } = fakeClient()
  const sent: [number, number][] = []
  let begin: () => void = () => undefined
  speech.start = () => new Promise<void>((r) => (begin = r))
  speech.chunk = async (_h, a) => {
    sent.push([a.seq, seconds(a.audio)])
    return { text: `글${a.seq}` }
  }
  speech.finish = async () => ({ text: ' 다 들었다 ' })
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
  // 5초가 한도라 나눠 보내고, 0.5초가 안 되는 소리는 모은다.
  expect(sent).toEqual([
    [0, 5],
    [1, 1],
  ])
  expect(await d.finish()).toBe('다 들었다')
  expect(sent[2]).toEqual([2, 0.2])
  expect(heard).toEqual(['글0', '글1', '글2'])
  expect(m.state.stopped).toBe(1)
})

test('시작하지 못하면 마이크를 놓는다', async () => {
  const { speech } = fakeClient()
  speech.start = async () => {
    throw new Error('모델이 없다')
  }
  const m = mic()
  const go = dictate({ speech, hostId: 'h', record: m.record, heard: () => undefined, stopped: () => undefined })
  await expect(go).rejects.toThrow('모델이 없다')
  expect(m.state.stopped).toBe(1)
})

test('중간에 끊기면 알리고, 끝낼 때 그 오류를 준다', async () => {
  const fake = fakeClient()
  fake.speech.chunk = async () => {
    throw new Error('끊겼다')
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
  await expect(d.finish()).rejects.toThrow('끊겼다')
  expect(fake.speechCalls).toEqual(['start', 'cancel'])
})

test('소리는 16비트 정수로 보내고 넘치는 값은 자른다', () => {
  const raw = atob(toBase64Pcm(new Float32Array([0, 1, -1, 2])))
  const view = new DataView(Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer)
  expect([0, 2, 4, 6].map((i) => view.getInt16(i, true))).toEqual([0, 32767, -32767, 32767])
})

test('무음 종료는 입력이 멎어도 실행하며 취소하면 타이머를 해제한다', async () => {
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
