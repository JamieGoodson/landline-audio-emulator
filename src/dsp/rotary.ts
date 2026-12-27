import { resample } from './codec'
import type { Section } from './filters'

// No. 16 transmitter: the 1965 Post Office account locates the 1.3 kHz
// peak and 2–2.5 kHz trough. Q, gain and other poles are synthetic.
export const diaphragm: Section[] = [
  ['hp', 305, 0.65],
  ['peak', 680, 2.1, -1.6],
  ['peak', 1300, 3.2, 4.6],
  ['peak', 2260, 2.3, -2.6],
  ['peak', 2720, 3.5, 1.5],
  ['lp', 3270, 0.7],
]

// The carbon capsule provides its own rising midrange. Avoid layering
// the electret sending EQ onto it.
export function rotarySend(presence: number): Section[] {
  return [
    ['peak', 1660, 0.93, presence * 0.55],
    ['lp', 3990, 0.75],
  ]
}

export const armature: Section[] = [
  ['hp', 255, 0.66],
  ['peak', 820, 3.6, 2.5],
  ['peak', 1090, 3.2, -1.6],
  ['peak', 1590, 4.2, 2.7],
  ['peak', 1970, 2.6, -1.3],
  ['peak', 2660, 4.4, 3.4],
  ['lp', 3470, 0.62],
  ['lp', 3640, 1.03],
]

// Model changing pressure on a bed of carbon grains. Slow contact
// rearrangement modulates sensitivity. Fast fluctuations in resistance
// produce noise proportional to diaphragm activity, even near zero crossings.
export function carbon(
  x: Float32Array, rate: number, noise: number,
  contactRandom: () => number, driftRandom: () => number,
) {
  const fs = rate * 2
  const hi = resample(x, rate, fs)
  const attack = 1 - Math.exp(-1 / (0.002 * fs))
  const release = 1 - Math.exp(-1 / (0.035 * fs))
  const driftRate = 1 - Math.exp(-1 / (0.085 * fs))
  const contactRate = 1 - Math.exp((-2 * Math.PI * 2150) / fs)
  // For a one-pole filter driven by uniform noise, restore unit variance
  // so the amount of granularity stays consistent across sample rates.
  const excitation = (k: number) => Math.sqrt(3 * k * (2 - k))
  const contactGain = excitation(contactRate)
  const driftGain = excitation(driftRate)
  const drive = 1.55, offset = Math.tanh(-0.5)
  const slope = drive * (1 - offset * offset)
  let envelope = 0, drift = 0, contact = 0
  for (let i = 0; i < hi.length; ++i) {
    const magnitude = Math.abs(hi[i])
    envelope += (magnitude - envelope) * (magnitude > envelope ? attack : release)
    // Smooth expansion, never a hard gate. Very soft sounds lose up to 10 dB.
    const sensitivity = 0.32 + 0.78 * envelope / (envelope + 0.018)
    drift = (1 - driftRate) * drift + driftGain * (2 * driftRandom() - 1)
    const v = hi[i] * sensitivity * (1 + 0.022 * drift)
    // Biased transfer gives dominant H2, then weaker higher harmonics.
    let y = (Math.tanh(v * drive - 0.5) - offset) / slope
    if (noise) {
      contact = (1 - contactRate) * contact + contactGain * (2 * contactRandom() - 1)
      y += noise * contact * (0.009 * envelope + 0.006 * v)
    }
    hi[i] = y
  }
  return resample(hi, fs, rate, x.length)
}
