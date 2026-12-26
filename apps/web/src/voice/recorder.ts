import { inputPreferences } from './input-preferences.js'
import { DICTATION_RATE } from '@pitter/protocol'

/** stop finishes after handing over all remaining sound. It also releases the microphone. */
export type Recorder = { stop(): Promise<void> }
export type Record = (onAudio: (samples: Float32Array) => void) => Promise<Recorder>

/** Listens to the microphone at 16kHz mono. */
export const recordMic: Record = async (onAudio) => {
  // Without https, the browser does not give the microphone at all.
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
        // Releases the microphone even if the audio device hangs without answering.
        await Promise.race([end, new Promise((r) => setTimeout(r, 500))])
        release()
      },
    }
  } catch (e) {
    release()
    throw e
  }
}
