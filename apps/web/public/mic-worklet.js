// 마이크 소리를 0.1초씩 모아 화면으로 넘긴다. 'end'를 받으면 남은 소리까지 넘기고 끝낸다.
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
