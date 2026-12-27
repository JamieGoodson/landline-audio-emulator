import worklet from './capture.worklet.js?raw'
import Renderer from './render.worker?worker&inline'
import type { Request, Take } from './dsp/model'

export type Result = { wet: Float32Array; gains: number[]; safe: number[] }
export type Impulse = Take & { name: string }

let context: AudioContext
let installed = false
export async function unlock() {
  context ??= new AudioContext()
  await context.resume()
  return context
}

export async function capture(onChunk: (part: Float32Array, rate: number) => void, ended: () => void) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw Error('Microphone access requires localhost or a secure browser window.')
  const ctx = await unlock()
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: { ideal: 1 },
      sampleRate: { ideal: 48000 },
      autoGainControl: false,
      noiseSuppression: false,
      echoCancellation: false,
    },
  })
  const close = () => stream.getTracks().forEach((t) => t.stop())
  try {
    const source = ctx.createMediaStreamSource(stream)
    const chunks: Float32Array[] = []
    let length = 0
    const append = (block: Float32Array) => {
      chunks.push(block)
      length += block.length
      onChunk(block, ctx.sampleRate)
    }
    let node: AudioNode
    let flush: () => Promise<void>
    if (ctx.audioWorklet) {
      if (!installed) {
        const url = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }))
        try {
          await ctx.audioWorklet.addModule(url)
        } finally {
          URL.revokeObjectURL(url)
        }
        installed = true
      }
      const recorder = new AudioWorkletNode(ctx, 'mono-capture')
      node = recorder
      let complete: () => void
      const done = new Promise<void>((resolve) => {
        complete = resolve
      })
      recorder.port.onmessage = ({ data }) => (data ? append(data) : complete())
      recorder.onprocessorerror = ended
      flush = () => {
        recorder.port.postMessage('stop')
        return Promise.race([done, new Promise<void>((resolve) => setTimeout(resolve, 500))])
      }
    } else {
      const legacy = ctx.createScriptProcessor(2048, 1, 1)
      legacy.onaudioprocess = (e) => append(e.inputBuffer.getChannelData(0).slice())
      node = legacy
      flush = async () => {
        legacy.onaudioprocess = null
      }
    }
    source.connect(node).connect(ctx.destination)
    stream.getAudioTracks()[0].onended = ended
    return async (): Promise<Take> => {
      await flush()
      close()
      source.disconnect()
      node.disconnect()
      if (!length) throw Error('No audio received. Check your microphone and try again.')
      const data = new Float32Array(length)
      let start = 0
      for (const c of chunks) {
        data.set(c, start)
        start += c.length
      }
      return { data, rate: ctx.sampleRate }
    }
  } catch (e) {
    close()
    throw e
  }
}

function buffer(ctx: BaseAudioContext, take: Take) {
  const b = ctx.createBuffer(1, take.data.length, take.rate)
  b.getChannelData(0).set(take.data)
  return b
}

export async function readAudio(file: File, ir = false): Promise<Take> {
  const bytes = await file.arrayBuffer()
  const view = new DataView(bytes)
  const wav =
    bytes.byteLength >= 28 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57415645
  if (ir && !wav) throw Error('Select a WAV impulse response.')
  // Use the source rate for ordinary WAV files, including float WAV exports.
  const rate = wav && view.getUint32(12) === 0x666d7420 ? view.getUint32(24, true) : 48000
  if (rate < 8000 || rate > 96000) throw Error('Choose a WAV between 8 and 96 kHz.')
  const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes)
  if (ir && decoded.duration > 2) throw Error('Choose a receiver impulse no longer than two seconds.')
  const data = new Float32Array(decoded.length)
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const chan = decoded.getChannelData(c)
    for (let j = 0; j < data.length; j++) data[j] += chan[j] / decoded.numberOfChannels
  }
  if (!data.every(Number.isFinite)) throw Error('Invalid audio samples.')
  if (ir && !data.some(Boolean)) throw Error('The impulse is silent.')
  return { data, rate }
}

async function convolve(take: Take, ir: Impulse) {
  let response = ir.data
  if (ir.rate !== take.rate) {
    const ctx = new OfflineAudioContext(1, Math.ceil((ir.data.length * take.rate) / ir.rate), take.rate)
    const src = ctx.createBufferSource()
    src.buffer = buffer(ctx, ir)
    src.connect(ctx.destination)
    src.start()
    response = (await ctx.startRendering()).getChannelData(0)
  }
  let center = 0,
    energy = 0
  for (let i = 0; i < response.length; i++) {
    if (Math.abs(response[i]) > Math.abs(response[center])) center = i
    energy += response[i] ** 2
  }
  if (!energy) throw Error('No usable receiver response.')
  const ctx = new OfflineAudioContext(1, take.data.length + center, take.rate)
  const src = ctx.createBufferSource(),
    conv = ctx.createConvolver()
  src.buffer = buffer(ctx, take)
  conv.normalize = false
  conv.buffer = buffer(ctx, { data: response.map((v) => v / Math.sqrt(energy)), rate: take.rate })
  src.connect(conv).connect(ctx.destination)
  src.start()
  return (await ctx.startRendering()).getChannelData(0).slice(center)
}

export function processTake(
  req: Request,
  ir: Impulse | null,
  success: (r: Result) => void,
  fail: (e: string) => void,
) {
  const worker = new Renderer()
  let cancelled = false
  const stop = () => {
    cancelled = true
    worker.terminate()
  }
  worker.onerror = (e) => {
    fail(e.message || 'Renderer unavailable.')
    stop()
  }
  worker.onmessage = async ({ data }) => {
    if (data.convolve) {
      try {
        if (!ir) throw Error('Load a receiver WAV first.')
        const convolved = await convolve({ data: data.convolve, rate: req.rate }, ir)
        if (!cancelled) worker.postMessage({ convolved }, [convolved.buffer])
      } catch (e) {
        if (!cancelled) fail(String(e))
        stop()
      }
    } else {
      if (data.error) fail(data.error)
      else success(data)
      stop()
    }
  }
  worker.postMessage(req)
  return stop
}

type Voice = { src: AudioBufferSourceNode; gain: GainNode }
export class Transport {
  private voices: Voice[] = []
  private buffers: AudioBuffer[] = []
  private started = 0
  private offset = 0
  private gains = [0, 1]
  loop = false
  playing = false
  get duration() {
    return this.buffers[0]?.duration ?? 0
  }
  get position() {
    if (!this.playing) return this.offset
    const t = this.offset + Math.max(0, context.currentTime - this.started)
    return this.loop ? t % this.duration : Math.min(t, this.duration)
  }
  setTake(take?: Take) {
    this.pause()
    this.offset = 0
    this.lastResult = undefined
    this.buffers = take ? [buffer(context, take)] : []
  }
  private fade(v: Voice, value: number, now: number) {
    const param = v.gain.gain
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now)
    else {
      param.cancelScheduledValues(now)
      param.setValueAtTime(param.value, now)
    }
    param.linearRampToValueAtTime(value, now + 0.012)
  }
  private retire(v: Voice) {
    const now = context.currentTime
    this.fade(v, 0, now)
    v.src.stop(now + 0.013)
  }
  private start(i: number, when: number, at: number) {
    const src = context.createBufferSource(),
      gain = context.createGain()
    src.buffer = this.buffers[i]
    src.loop = this.loop
    src.connect(gain).connect(context.destination)
    gain.gain.value = 0
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(this.gains[i], when + 0.012)
    src.onended = () => {
      src.disconnect()
      gain.disconnect()
    }
    src.start(when, at)
    this.voices[i] = { src, gain }
  }
  update(take: Take, result: Result, processed: boolean, match: boolean) {
    const [dry, wet] = match ? result.gains : result.safe
    this.gains = processed ? [0, wet] : [dry, 0]
    const now = context.currentTime
    if (this.lastResult !== result) {
      this.buffers[1] = buffer(context, { data: result.wet, rate: take.rate })
      this.lastResult = result
      if (this.playing) {
        if (this.voices[1]) this.retire(this.voices[1])
        this.start(1, now, this.position)
      }
    }
    this.voices.forEach((v, i) => this.fade(v, this.gains[i], now))
  }
  private lastResult?: Result
  play() {
    if (!this.duration || this.playing) return
    if (this.offset >= this.duration) this.offset = 0
    this.started = context.currentTime
    this.playing = true
    this.buffers.forEach((_, i) => this.start(i, this.started, this.offset))
  }
  pause() {
    this.offset = this.position
    this.playing = false
    this.voices.forEach((v) => this.retire(v))
    this.voices = []
  }
  seek(seconds: number) {
    const resume = this.playing
    this.pause()
    this.offset = Math.max(0, Math.min(this.duration, seconds))
    if (resume) this.play()
  }
  toggleLoop() {
    this.offset = this.position
    if (this.playing) this.started = context.currentTime
    this.loop = !this.loop
    this.voices.forEach((v) => {
      v.src.loop = this.loop
    })
  }
}
