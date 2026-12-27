export const db = (level: number) => 10 ** (level / 20)
type Kind = 'hp' | 'lp' | 'peak' | 'allpass'
export type Section = [Kind, number, number?, number?]

// RBJ cookbook biquads. Delay state stays in double precision.
export function filter(x: Float32Array, rate: number, sections: Section[]) {
  for (const [kind, freq, q = Math.SQRT1_2, gain = 0] of sections) {
    const w = 2 * Math.PI * Math.min(freq / rate, 0.49)
    const c = Math.cos(w),
      alpha = Math.sin(w) / (2 * q)
    const a = db(gain / 2)
    const a0 = 1 + alpha / a,
      a1 = -2 * c,
      a2 = 1 - alpha / a
    const [b0, b1, b2] =
      kind === 'peak'
        ? [1 + alpha * a, a1, 1 - alpha * a]
        : kind === 'allpass'
          ? [a2, a1, a0]
          : kind === 'hp'
            ? [(1 + c) / 2, -1 - c, (1 + c) / 2]
            : [(1 - c) / 2, 1 - c, (1 - c) / 2]
    let s1 = 0,
      s2 = 0
    for (let i = 0; i < x.length; i++) {
      const y = (b0 * x[i] + s1) / a0
      s1 = b1 * x[i] - a1 * y + s2
      s2 = b2 * x[i] - a2 * y
      x[i] = y
    }
  }
  return x
}

// Four symmetric T sections, 600 ohms at each end. Diagonalize the
// conductance matrix in even and odd modes to get four real pole rates.
// The through transfer has constant numerator (no finite zeros).
export function copper(x: Float32Array, rate: number, km: number) {
  if (!km) return
  const r = (178 * km) / 4,
    capacitance = (50e-9 * km) / 4
  const coupling = 1 / r
  const outer = 1 / (600 + r / 2) + coupling
  const dc = 1200 / (1200 + 4 * r)
  for (let i = 0; i < x.length; ++i) x[i] *= dc
  for (const inner of [coupling, 3 * coupling]) {
    const split = Math.hypot(outer - inner, 2 * coupling)
    for (const sign of [-1, 1]) {
      const pole = (outer + inner + sign * split) / (2 * capacitance)
      const b = pole / (2 * rate + pole)
      let state = 0
      for (let i = 0; i < x.length; ++i) {
        const y = b * x[i] + state
        state = b * x[i] + (1 - 2 * b) * y
        x[i] = y
      }
    }
  }
}

export const port: Section[] = [
  ['hp', 195, 0.59],
  ['peak', 780, 1.8, -1.25],
  ['peak', 2860, 2.4, 1.1],
  ['lp', 3980, 0.77],
]
export const send: Section[] = [
  ['peak', 370, 0.65, -3.6],
  ['peak', 1840, 0.82, 4.4],
  ['peak', 2550, 3.1, -1.1],
  ['lp', 4150],
]
export const channel: Section[] = [
  ['hp', 58],
  ['lp', 3650, 0.8],
]
export const receive: Section[] = [
  ['hp', 183, 0.6],
  ['peak', 565, 1.55, 1.55],
  ['peak', 1120, 2.2, -1.25],
  ['peak', 1590, 2.6, 1.25],
  ['peak', 2210, 1.9, -0.85],
  ['peak', 2970, 2.45, 3.1],
  ['lp', 3870, 0.54],
  ['lp', 3870, 1.3],
]
