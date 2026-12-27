import { comparisonGains, finish, peak, render, type Request } from './dsp/model'

let pending: Request
self.onmessage = ({ data }: MessageEvent<Request | { convolved: Float32Array }>) => {
  try {
    let wet: Float32Array
    if ('convolved' in data) {
      wet = data.convolved
    } else {
      pending = data
      wet = render(data)
      if (data.preset !== 'basic' && data.settings.ir.enabled) {
        postMessage({ convolve: wet }, { transfer: [wet.buffer] })
        return
      }
    }
    const { data: dry, rate, settings, preset } = pending
    if (preset !== 'basic') finish(wet, rate, settings)
    const gains = comparisonGains(dry, wet, rate)
    const safe = [Math.min(1, 1 / peak(dry)), Math.min(1, 1 / peak(wet))]
    if (!Number.isFinite(peak(wet))) throw Error('Invalid audio samples.')
    postMessage({ wet, gains, safe }, { transfer: [wet.buffer] })
  } catch (e) {
    postMessage({ error: String(e) })
  }
}
