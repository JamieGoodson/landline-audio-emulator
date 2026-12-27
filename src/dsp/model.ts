import { pcmChannel, resample } from './codec'
import { channel, copper, db, filter, port, receive, send, type Section } from './filters'
import { presets, type Preset, type Telephone } from './presets'
import { armature, carbon, diaphragm, rotarySend } from './rotary'

export const stages = {
  input: ['Input conditioning', 'Target', -30, -16, 1, 'dB', -21],
  mic: ['Electret microphone', 'Sensitivity', -6, 6, 0.5, 'dB', 0],
  amp: ['Analogue preamp', 'Drive', 0, 150, 5, '%', 100],
  tx: ['Sending line', 'Length', 0, 5, 0.1, 'km', 1.4],
  noise: ['Electrical noise', 'Noise trim', -24, 12, 1, 'dB', 0],
  bandwidth: ['Telephone bandwidth', 'Presence', 0, 6, 0.1, 'dB', 4.4],
  phase: ['Group delay', 'Upper pole', 3000, 3800, 50, 'Hz', 3500],
  codec: ['G.711', 'Input trim', -6, 6, 1, 'dB', 0],
  rx: ['Receiving line', 'Length', 0, 5, 0.1, 'km', 1.2],
  ear: ['Moving-coil receiver', 'Excursion', 0, 150, 5, '%', 100],
  ir: ['Custom receiver IR', 'Trim', -12, 12, 1, 'dB', 0],
  echo: ['Hybrid reflection', 'Level', -65, -40, 1, 'dB', -52],
  output: ['Output conditioning', 'Ceiling', -6, 0, 0.5, 'dB', -1],
} as const
export type Key = keyof typeof stages
export const keys = Object.keys(stages) as Key[]
export type Settings = Record<Key, { enabled: boolean; value: number }>
export const defaults = Object.fromEntries(
  keys.map((k) => [
    k,
    {
      enabled: k !== 'echo' && k !== 'ir',
      value: stages[k][6],
    },
  ]),
) as Settings
export function stageName(key: Key, preset: Preset) {
  if (preset !== 'basic') {
    const phone = presets[preset]
    if (key === 'codec') return `G.711 ${phone.law} · 8 kHz`
    if (key === 'noise') return `Electrical noise · ${phone.mains} Hz`
    if (phone.handset === 'carbon') {
      if (key === 'mic') return 'Carbon granule microphone'
      if (key === 'amp') return 'Transmission circuit'
      if (key === 'ear') return 'Rocking-armature receiver'
    }
  }
  return stages[key][0]
}
export type Take = { data: Float32Array; rate: number }
export type Request = Take & { preset: Preset; settings: Settings; seed: number }

function random(seed: number) {
  let state = seed | 0 || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 4294967296
  }
}

function hiss(x: Float32Array, rate: number, seed: number, level: number) {
  const rand = random(seed)
  const gain = level * Math.sqrt((3 * rate) / 48000)
  let last = 0
  for (let i = 0; i < x.length; i++) {
    const n = gain * (rand() * 2 - 1)
    x[i] += 0.76 * n + 0.24 * last
    last = n
  }
}

function interference(x: Float32Array, rate: number, seed: number, level: number, mains: number) {
  const rand = random(seed)
  const phase = 2 * Math.PI * rand()
  // Use a whole second when a single cycle spans a fractional sample count.
  const period = rate % mains === 0 ? rate / mains : rate
  const buzz = Array.from({ length: period }, (_, i) => {
    const p = phase + (2 * Math.PI * mains * i) / rate
    return (
      Math.sin(p) +
      0.45 * Math.sin(2 * p) +
      0.26 * Math.sin(3 * p) +
      0.09 * Math.sin(6 * p) +
      0.045 * Math.sin(10 * p) +
      0.028 * Math.sin(14 * p)
    )
  })
  let impulse = 0
  for (let i = 0; i < x.length; i++) {
    if (rand() < 0.28 / rate) impulse = (rand() - 0.5) * 0.006
    x[i] += level * (0.00036 * buzz[i % buzz.length] + impulse)
    impulse *= 0.56
  }
}

export function peak(x: Float32Array) {
  let top = 0
  for (const sample of x) top = Math.max(top, Math.abs(sample))
  return top
}

function scale(x: Float32Array, gain: number) {
  for (let i = 0; i < x.length; i++) x[i] *= gain
}

// Estimate active level in 20 ms frames. Never gate or ride the signal.
export function active(x: Float32Array, rate: number) {
  const frame = Math.round(rate * 0.02)
  const energies: number[] = []
  let max = 0
  for (let i = 0; i < x.length; i += frame) {
    let energy = 0
    const end = Math.min(i + frame, x.length)
    for (let j = i; j < end; ++j) energy += x[j] ** 2
    energy /= end - i
    energies.push(energy)
    max = Math.max(max, energy)
  }
  let total = 0,
    count = 0
  for (const e of energies)
    if (e > max * 0.00316) {
      total += e
      count++
    }
  return Math.sqrt(total / (count || 1))
}

function shape(x: Float32Array, rate: number, drive: number, bias: number) {
  if (!drive) return x
  const hi = resample(x, rate, rate * 2)
  const zero = Math.tanh(bias)
  const slope = drive * (1 - zero * zero)
  for (let i = 0; i < hi.length; ++i) hi[i] = (Math.tanh(hi[i] * drive + bias) - zero) / slope
  return resample(hi, rate * 2, rate, x.length)
}

const basic: Section[] = [
  ['hp', 300],
  ['lp', 3400],
]

// Run the same linear path on a short probe to measure bulk arrival delay.
// The frequency-dependent phase deviations themselves remain in the audio.
function path(x: Float32Array, rate: number, s: Settings, seed: number, phone: Telephone, probe = false) {
  const vintage = phone.handset === 'carbon'
  const trim = !probe && s.noise.enabled ? db(s.noise.value) : 0
  const noise = vintage ? trim * db(4) : trim
  if (s.input.enabled) {
    filter(x, rate, [['hp', 15]])
    if (!probe) scale(x, Math.min(16, db(s.input.value) / active(x, rate), 0.69 / peak(x)))
  }
  if (s.mic.enabled) {
    filter(x, rate, vintage ? diaphragm : port)
    if (!probe) {
      scale(x, db(s.mic.value))
      x = vintage
        ? carbon(x, rate, trim, random(seed ^ 0xbced), random(seed ^ 0x7a19))
        : shape(x, rate, 0.38, 0.018)
      if (noise) hiss(x, rate, seed ^ 0x233, noise * 0.00051)
    }
  }
  if (s.amp.enabled) {
    if (noise) hiss(x, rate, seed ^ 0x84, noise * 0.00039)
    if (!probe) x = shape(x, rate, (vintage ? 0.004 : 0.008) * s.amp.value, 0.095)
    filter(x, rate, [['hp', 22]])
  }
  if (s.tx.enabled) copper(x, rate, s.tx.value)
  if (noise) {
    hiss(x, rate, seed ^ 0x2713, noise * 0.00079)
    interference(x, rate, seed, noise, phone.mains)
  }
  if (s.bandwidth.enabled) {
    const sections = send.slice()
    sections[1] = ['peak', 1840, 0.82, s.bandwidth.value]
    filter(x, rate, vintage ? rotarySend(s.bandwidth.value) : sections)
    filter(x, rate, channel)
  }
  if (s.phase.enabled) filter(x, rate, [['allpass', s.phase.value, 1.15]])
  if (s.codec.enabled && !probe) x = pcmChannel(x, rate, db(s.codec.value), phone.law)
  if (s.rx.enabled) {
    copper(x, rate, s.rx.value)
    if (noise) {
      hiss(x, rate, seed ^ 0x7537, noise * 0.00024)
      interference(x, rate, seed ^ 0x322, noise * 0.6, phone.mains)
    }
  }
  if (s.ear.enabled && !s.ir.enabled) {
    filter(x, rate, vintage ? armature : receive)
    if (!probe) x = vintage
      ? shape(x, rate, 0.014 * s.ear.value, -0.135)
      : shape(x, rate, 0.009 * s.ear.value, -0.047)
  }
  return x
}

export function render(req: Request) {
  const { data, rate, preset, settings: s, seed } = req
  if (rate < 8000 || !data.length) throw Error('Unsupported recording format.')
  if (preset === 'basic') return filter(data.slice(), rate, basic)
  const probe = new Float32Array(Math.round(rate * 0.01))
  probe[0] = 1
  const phone = presets[preset]
  path(probe, rate, s, seed, phone, true)
  const top = peak(probe)
  const delay = s.output.enabled ? probe.findIndex((v) => Math.abs(v) === top) : 0
  const padded = new Float32Array(data.length + delay)
  padded.set(data)
  return path(padded, rate, s, seed, phone).slice(delay)
}

export function finish(x: Float32Array, rate: number, s: Settings) {
  if (s.ir.enabled) scale(x, db(s.ir.value))
  if (s.echo.enabled) {
    const tap = filter(x.slice(), rate, [
      ['hp', 510],
      ['lp', 2230],
    ])
    const delay = Math.round(rate * 0.0028)
    for (let i = delay; i < x.length; i++) x[i] -= db(s.echo.value) * tap[i - delay]
  }
  if (s.output.enabled) scale(x, Math.min(1, db(s.output.value) / peak(x)))
  return x
}

// Active speech RMS with a light perceptual weighting. Only affects monitoring.
export function comparisonGains(dry: Float32Array, wet: Float32Array, rate: number) {
  const weight = (x: Float32Array) =>
    active(
      filter(x.slice(), rate, [
        ['hp', 85],
        ['peak', 2750, 0.7, 3.5],
      ]),
      rate,
    )
  const a = weight(dry),
    b = weight(wet)
  const ratio = a && b ? Math.min(8, a / b) : 1
  const trim = Math.min(1, 0.96 / peak(dry), 0.96 / (peak(wet) * ratio))
  return [trim, trim * ratio]
}
