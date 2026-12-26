// Collects microphone audio in 0.1 second pieces and passes it to the page. On 'end' it passes the remaining audio and stops.
const SIZE = 1600
class Mic extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(SIZE)
    this.length = 0
    this.done = false
    this.port.onmessage = () => {
      this.port.postMessage(this.buffer.slice(0, this.length))
      this.port.postMessage('end')
      this.done = true
    }
  }
  process(inputs) {
    if (this.done) return false
    for (const v of inputs[0]?.[0] ?? []) {
      this.buffer[this.length++] = v
      if (this.length < SIZE) continue
      this.port.postMessage(this.buffer.slice())
      this.length = 0
    }
    return true
  }
}
registerProcessor('krill-mic', Mic)
