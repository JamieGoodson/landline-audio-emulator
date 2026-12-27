import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { encodeMu, decodeMu, pcmChannel } from '../src/dsp/codec'
import { defaults, finish, keys, peak, render, type Key } from '../src/dsp/model'
import type { Preset } from '../src/dsp/presets'

const rate = 48000
const tone = (hz: number, amplitude = 0.125) =>
  Float32Array.from({ length: rate * 0.3 }, (_, i) => amplitude * Math.sin((i * hz * 2 * Math.PI) / rate))

function isolated(...enabled: Key[]) {
  const settings = structuredClone(defaults)
  for (const key of keys) settings[key].enabled = enabled.includes(key)
  return settings
}

function run(preset: Preset, data: Float32Array, settings = defaults, seed = 1995, fs = rate) {
  return finish(render({ data, rate: fs, preset, settings, seed }), fs, settings)
}

function magnitude(x: Float32Array, hz: number) {
  let real = 0, imag = 0
  // Analyse the middle 100 ms, after the envelope and IIR transients settle.
  for (let i = 4800; i < 9600; i++) {
    const p = (2 * Math.PI * i * hz) / rate
    real += x[i] * Math.cos(p)
    imag += x[i] * Math.sin(p)
  }
  return (2 * Math.hypot(real, imag)) / 4800
}

const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length)

test('μ-law matches the CPython audioop encoder and both audioop and FFmpeg decoders', () => {
  // Signed int16 ramp from -32768 through 32767. Decoded output is little endian.
  const encoded = Buffer.alloc(65536), decoded = Buffer.alloc(512)
  for (let x = -32768; x <= 32767; ++x) encoded[x + 32768] = encodeMu(x)
  for (let word = 0; word < 256; ++word) {
    decoded.writeInt16LE(decodeMu(word), word * 2)
    // Both signed zeros decode to zero. The encoder emits positive zero.
    assert.equal(encodeMu(decodeMu(word)), word === 0x7f ? 0xff : word)
  }
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
  assert.equal(hash(encoded), '81d633c9e6972a18c74a58720b96cb8ca0bdd096d4060b646dd708c3b846019a')
  assert.equal(hash(decoded), '3dab54339e520bb2c924826e3b72a917a2b612e9fd12fc867500f1d983a75827')
})

test('regional models share their acoustic path, and only the American phone uses μ-law', () => {
  const x = tone(850)
  const paired = structuredClone(defaults)
  paired.noise.enabled = paired.codec.enabled = false
  assert.deepEqual(run('american', x, paired), run('british', x, paired))
  const codec = isolated('codec')
  const us = run('american', x, codec)
  assert.deepEqual(us, pcmChannel(x, rate, 1, 'μ-law'))
  assert.notDeepEqual(us, run('british', x, codec))
  assert.deepEqual(run('rotary', x, codec), pcmChannel(x, rate, 1, 'A-law'))
})

test('regional electrical interference uses the right mains frequency and harmonics', () => {
  const blank = tone(0)
  for (const preset of ['american', 'british', 'rotary'] as const) {
    const y = run(preset, blank, isolated('noise'))
    const [on, off] = preset === 'american' ? [60, 50] : [50, 60]
    for (const h of [1, 2, 3]) assert.ok(magnitude(y, h * on) > 2 * magnitude(y, h * off))
  }
})

test('carbon sensitivity falls at low levels, with a dominant H2 that rises with drive', () => {
  const mic = isolated('mic')
  function measure(amp: number) {
    const y = run('rotary', tone(400, amp), mic)
    const f = magnitude(y, 400)
    return { gain: f / amp, h2: magnitude(y, 800) / f, h3: magnitude(y, 1200) / f }
  }
  const soft = measure(0.002), normal = measure(0.125), loud = measure(0.3)
  assert.ok(soft.gain < normal.gain * 0.6)
  assert.ok(normal.h2 > 0.02 && normal.h2 < 0.06 && normal.h2 > 5 * normal.h3)
  assert.ok(loud.h2 > 1.8 * normal.h2 && loud.h2 < 0.12)
})

test('carbon contact noise follows signal level, repeatably, without loud idle crackle', () => {
  const mic = isolated('mic'), noisy = isolated('mic', 'noise')
  function noise(x: Float32Array) {
    const clean = run('rotary', x, mic)
    const wet = run('rotary', x, noisy)
    assert.deepEqual(wet, run('rotary', x, noisy))
    return rms(wet.map((v, i) => v - clean[i]))
  }
  const quiet = tone(0)
  assert.ok(noise(tone(1300, 0.25)) > noise(quiet) * 1.5)
  const idle = run('rotary', quiet)
  assert.ok(rms(idle) > rms(run('british', quiet)) && peak(idle) < 0.005)
  assert.notDeepEqual(run('rotary', tone(550), mic, 17), run('rotary', tone(550), mic, 42))
})

test('rotary handset has a 1.3 kHz peak, a presence dip and subdued band edges', () => {
  const level = (preset: Preset, f: number) => magnitude(run(preset, tone(f)), f)
  assert.ok(level('rotary', 1300) > 1.8 * level('rotary', 2250))
  for (const f of [300, 3400]) {
    const relative = (p: Preset) => level(p, f) / level(p, 1300)
    assert.ok(relative('rotary') < relative('british') * 0.75)
  }
})

test('both new profiles preserve the original, duration, alignment, bypass and output ceiling', () => {
  for (const preset of ['american', 'rotary'] as const) {
    for (const fs of [8000, 16000, 44100, 48000, 96000]) {
      const x = new Float32Array(fs / 5 + 7)
      x[1000] = 1
      const copy = x.slice()
      const wet = run(preset, x, defaults, 1995, fs)
      assert.deepEqual(x, copy)
      assert.equal(wet.length, x.length)
      assert.ok(wet.every(Number.isFinite) && peak(wet) <= 0.89126)
      const offset = wet.map(Math.abs).indexOf(peak(wet)) - 1000
      assert.ok(Math.abs(offset) <= Math.ceil(fs * 0.00012), preset + ' ' + fs + ' offset ' + offset)
      assert.deepEqual(run(preset, x, isolated(), 1995, fs), x)
    }
  }
})
