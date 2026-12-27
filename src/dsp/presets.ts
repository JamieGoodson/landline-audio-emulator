export const presets = {
  british: {
    label: 'British Landline (1995)',
    file: 'british-landline-1995.wav',
    law: 'A-law',
    mains: 50,
    handset: 'electret',
  },
  american: {
    label: 'American Landline (1995)',
    file: 'american-landline-1995.wav',
    law: 'μ-law',
    mains: 60,
    handset: 'electret',
  },
  rotary: {
    label: 'Vintage Rotary Telephone (1960s–1970s)',
    file: 'vintage-rotary-telephone.wav',
    law: 'A-law',
    mains: 50,
    handset: 'carbon',
  },
  basic: {
    label: 'Basic Band-Pass Filter',
    file: 'basic-band-pass.wav',
  },
} as const

export type Preset = keyof typeof presets
export type Telephone = (typeof presets)[Exclude<Preset, 'basic'>]
