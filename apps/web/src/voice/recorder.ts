import { inputPreferences } from './input-preferences.js'
import { DICTATION_RATE } from '@pitter/protocol'

/** stop은 남은 소리를 모두 넘긴 뒤 끝난다. 마이크도 놓는다. */
export type Recorder = { stop(): Promise<void> }
export type Record = (onAudio: (samples: Float32Array) => void) => Promise<Recorder>

/** 마이크를 16kHz 모노로 듣는다. */
export const recordMic: Record = async (onAudio) => {
  // https가 아니면 브라우저가 마이크를 아예 주지 않는다.
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError')
  const { deviceId } = inputPreferences()
  const media = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })
  let audio: AudioContext | undefined
  const release = () => {
    media.getTracks().forEach((t) => t.stop())
    void audio?.close().catch(() => undefined)
  }
  try {
    audio = new AudioContext({ sampleRate: DICTATION_RATE })
    await audio.audioWorklet.addModule('/mic-worklet.js')
    await audio.resume()
    const node = new AudioWorkletNode(audio, 'krill-mic', { numberOfOutputs: 0 })
    let ended: () => void = () => undefined
    const end = new Promise<void>((r) => (ended = r))
    node.port.onmessage = (e: MessageEvent<Float32Array | 'end'>) => (e.data === 'end' ? ended() : onAudio(e.data))
    audio.createMediaStreamSource(media).connect(node)
    return {
      stop: async () => {
        node.port.postMessage('end')
        // 소리 장치가 멈춰 답이 없어도 마이크는 놓는다.
        await Promise.race([end, new Promise((r) => setTimeout(r, 500))])
        release()
      },
    }
  } catch (e) {
    release()
    throw e
  }
}
