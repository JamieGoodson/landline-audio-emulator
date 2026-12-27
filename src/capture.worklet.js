class MonoCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Float32Array(2048)
    this.used = 0
    this.stopped = false
    this.port.onmessage = () => {
      this.stopped = true
      if (this.used) this.flush()
      this.port.postMessage(null)
    }
  }
  flush() {
    const data = this.block.slice(0, this.used)
    this.port.postMessage(data, [data.buffer])
    this.used = 0
  }
  process(inputs) {
    if (this.stopped) return false
    const channels = inputs[0]
    if (channels.length) {
      for (let i = 0; i < channels[0].length; ++i) {
        let sum = 0
        for (const channel of channels) sum += channel[i]
        this.block[this.used++] = sum / channels.length
        if (this.used === this.block.length) this.flush()
      }
    }
    // Leave the output silent. No monitoring or sidetone.
    return true
  }
}
registerProcessor('mono-capture', MonoCapture)
