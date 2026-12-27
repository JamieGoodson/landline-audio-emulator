// G.711 A-law. Input and output are signed 16-bit linear PCM units.
export function encode(pcm: number) {
  const value = Math.max(-32768, Math.min(32767, Math.round(pcm)))
  const magnitude = value < 0 ? ~value : value
  const segment = Math.max(0, 24 - Math.clz32(magnitude))
  const interval = (magnitude >> Math.max(4, segment + 3)) & 15
  return ((segment << 4) | interval) ^ (value < 0 ? 0x55 : 0xd5)
}

export function decode(byte: number) {
  const word = byte ^ 0x55
  const segment = (word >> 4) & 7
  const midpoint = ((word & 15) << 4) + 8
  const magnitude = segment ? (midpoint + 256) << (segment - 1) : midpoint
  return word & 128 ? magnitude : -magnitude
}

// G.711 μ-law uses 14-bit input, a 33-unit bias and complemented bits.
// Shift before taking the magnitude to preserve negative decision thresholds.
export function encodeMu(pcm: number) {
  const value = Math.max(-32768, Math.min(32767, Math.round(pcm))) >> 2
  const magnitude = Math.min(8191, Math.abs(value) + 33)
  const segment = 26 - Math.clz32(magnitude)
  const interval = (magnitude >> (segment + 1)) & 15
  return ((segment << 4) | interval) ^ (value < 0 ? 0x7f : 0xff)
}

export function decodeMu(byte: number) {
  const word = byte ^ 0xff
  const magnitude = (((word & 15) * 8 + 132) << ((word >> 4) & 7)) - 132
  return word & 128 ? 0 - magnitude : magnitude
}

const laws = {
  'A-law': { encode, decode },
  'μ-law': { encode: encodeMu, decode: decodeMu },
}

// Fractional-delay polyphase FIR. Index each output from its absolute sample
// time, so ratios such as 441/80 never accumulate floating-point drift.
// Reading both sides of t removes the linear-phase kernel's bulk delay.
export function resample(
  input: Float32Array,
  from: number,
  to: number,
  length = Math.ceil((input.length * to) / from),
  telephone = false,
) {
  const rate = Math.min(from, to)
  const cutoff = (telephone ? 3700 : rate * 0.45) / from
  const radius = Math.ceil(((telephone ? 80 : 16) * from) / rate)
  const phases = new Map<number, Float64Array>()
  const output = new Float32Array(length)
  for (let j = 0; j < length; ++j) {
    const center = Math.floor((j * from) / to)
    const phase = (j * from) % to
    let taps = phases.get(phase)
    if (!taps) {
      taps = new Float64Array(2 * radius + 1)
      let sum = 0
      for (let k = -radius; k <= radius; ++k) {
        const d = k - phase / to
        if (Math.abs(d) > radius) continue
        const w = (Math.PI * d) / radius
        const window = telephone
          ? 0.35875 + 0.48829 * Math.cos(w) + 0.14128 * Math.cos(2 * w) + 0.01168 * Math.cos(3 * w)
          : 0.42 + 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w)
        const sinc = d === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * d) / (Math.PI * d)
        sum += taps[k + radius] = window * sinc
      }
      for (let k = 0; k < taps.length; ++k) taps[k] /= sum
      phases.set(phase, taps)
    }
    let y = 0
    const end = Math.min(radius, input.length - center - 1)
    for (let k = Math.max(-radius, -center); k <= end; k++) y += input[center + k] * taps[k + radius]
    output[j] = y
  }
  return output
}

export function pcmChannel(input: Float32Array, rate: number, trim: number, law: keyof typeof laws = 'A-law') {
  const codec = laws[law]
  const samples = resample(input, rate, 8000, undefined, true)
  // Prevent converter overload with a single pad over the whole take.
  let peak = 0
  for (const x of samples) peak = Math.max(peak, Math.abs(x))
  const gain = Math.min(trim, 0.98 / peak)
  for (let i = 0; i < samples.length; i++) {
    samples[i] = codec.decode(codec.encode(samples[i] * 32768 * gain)) / (32768 * gain)
  }
  return resample(samples, 8000, rate, input.length, true)
}
