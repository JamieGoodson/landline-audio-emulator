import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { encode, decode, resample, pcmChannel } from '../src/dsp/codec'
import { filter, port, send, receive, copper } from '../src/dsp/filters'
import { active, defaults, keys, render, finish, peak, comparisonGains } from '../src/dsp/model'
import { wav } from '../src/wav'

const rate = 48000
const tone = (hz: number, fs = rate, n = fs / 5) =>
  Float32Array.from({ length: n }, (_, i) => 0.125 * Math.sin((i * hz * 2 * Math.PI) / fs))
const level = (x: Float32Array) => 20 * Math.log10(active(x, rate))
const run = (data: Float32Array, fs = rate, seed = 1995, settings = defaults) =>
  finish(render({ data, rate: fs, preset: 'british', settings, seed }), fs, settings)

test('A-law matches independent reference across every 16-bit input and all codewords', () => {
  // CPython 3 audioop.lin2alaw(pack("<65536h", *range(-32768,32768)), 2)
  // and audioop.alaw2lin(bytes(range(256)), 2), independently checked with FFmpeg for decode.
  const encoded = Buffer.alloc(65536),
    decoded = Buffer.alloc(512)
  for (let i = -32768; i <= 32767; i++) encoded[i + 32768] = encode(i)
  for (let i = 0; i < 256; ++i) {
    decoded.writeInt16LE(decode(i), 2 * i)
    assert.equal(encode(decode(i)), i)
  }
  const hash = (x) => createHash('sha256').update(x).digest('hex')
  assert.equal(hash(encoded), '38488f6fd710f4686360edc4d38639f96c491595ef93f8eb8d62d5e07ca6ce7b')
  assert.equal(hash(decoded), 'e04788d110e58ff8c70c93b8480190d973e3b67876b6119abbaec766cc75c174')
  assert.deepEqual([-32768, -1, 0, 32767].map(encode), [0x2a, 0x55, 0xd5, 0xaa])
})

test('band-limited 8 kHz conversion passes 3.4 kHz, rejects folding and preserves time', () => {
  for (const fs of [44100, 48000, 96000]) {
    const down = (hz: number) => resample(tone(hz, fs), fs, 8000, undefined, true).slice(110, -110)
    assert.ok(Math.abs(peak(down(3400)) - 0.125) < 0.0001)
    for (const hz of [4030, 5100, 7300, 11300]) assert.ok(peak(down(hz)) < 0.00001)
    const x = new Float32Array(fs + 7)
    x[fs / 2] = 0.5
    const y = pcmChannel(x, fs, 1)
    assert.equal(y.length, x.length)
    assert.equal(y.indexOf(peak(y)), fs / 2)
  }
})

test('basic preset uses exactly two second-order filters and preserves the dry take', () => {
  const x = tone(300),
    copy = x.slice()
  const y = render({ data: x, rate, preset: 'basic', settings: defaults, seed: 42 })
  assert.deepEqual(x, copy)
  assert.deepEqual(
    y,
    filter(copy, rate, [
      ['hp', 300],
      ['lp', 3400],
    ]),
  )
  assert.ok(Math.abs(level(y) - level(x) + 3.01) < 0.1)
})

test('all UK stages bypassed are transparent', () => {
  const s = structuredClone(defaults)
  for (const key of keys) s[key].enabled = false
  const x = tone(634)
  assert.deepEqual(run(x, rate, 1995, s), x)
})

test('UK render remains aligned, finite, non-destructive and below the output ceiling', () => {
  for (const fs of [16000, 44100, 48000, 96000]) {
    const input = new Float32Array(fs / 4 + 3)
    input[1200] = 1
    const copy = input.slice(),
      wet = run(input, fs)
    assert.deepEqual(copy, input)
    assert.equal(input.length, wet.length)
    const magnitude = wet.map(Math.abs)
    const offset = magnitude.indexOf(peak(wet)) - 1200
    assert.ok(Math.abs(offset) <= Math.ceil(0.00012 * fs), String(offset))
    assert.ok(peak(wet) <= 0.89126 && wet.every(Number.isFinite))
  }
  const hot = tone(1780).map((x) => x * 20)
  assert.ok(peak(run(hot)) <= 0.89126)
})

test('noise is seeded and 40–50 dB below active tone level', () => {
  const silence = new Float32Array(rate / 2)
  const noise = run(silence)
  assert.deepEqual(run(silence), noise)
  assert.notDeepEqual(run(silence, rate, 111), noise)
  const difference = level(run(tone(1000))) - level(noise)
  assert.ok(difference > 40 && difference < 50, String(difference))
})

test('handset response follows TBR 38 tables 1 and 2 at voice-band test points', () => {
  const limits = (points: number[][], f: number) => {
    for (let i = 1; i < points.length; i++) {
      const [a, lo] = points[i - 1],
        [b, hi] = points[i]
      if (f <= b) return lo + ((hi - lo) * Math.log(f / a)) / Math.log(b / a)
    }
    throw Error('outside mask')
  }
  for (const hz of [
    100, 200, 250, 300, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 2800, 3000, 3150, 3400,
    4000, 5000, 6300, 8000,
  ]) {
    const x = tone(hz)
    const gain = (sections) =>
      level(filter(x.slice(), rate, sections).slice(1500)) - level(x.slice(1500))
    // Arbitrary zero per mask, separate from gain through the network.
    const tx = gain([...port, ...send]) - 3,
      rx = gain(receive) - 1.5
    assert.ok(
      tx <=
        limits(
          [
            [100, -9],
            [2000, 4],
            [4000, 4],
            [8000, -13],
          ],
          hz,
        ),
      'send upper ' + hz,
    )
    assert.ok(
      rx <=
        limits(
          [
            [100, -10],
            [200, 2],
            [4000, 2],
            [8000, -15],
          ],
          hz,
        ),
      'receive upper ' + hz,
    )
    if (hz >= 300 && hz <= 3400) {
      assert.ok(
        tx >=
          limits(
            [
              [300, -14],
              [2000, -6],
              [3400, -11],
            ],
            hz,
          ),
        'send lower ' + hz,
      )
      assert.ok(
        rx >=
          limits(
            [
              [300, -9],
              [1000, -7],
              [3400, -12],
            ],
            hz,
          ),
        'receive lower ' + hz,
      )
    }
    if (hz === 8000) assert.ok(rx < -22)
  }
})

test('longer local loops have more insertion loss and greater treble loss', () => {
  const gain = (hz: number, km: number) => {
    const x = tone(hz),
      before = level(x)
    copper(x, rate, km)
    return level(x) - before
  }
  assert.ok(gain(1000, 3) < gain(1000, 1))
  assert.ok(gain(3400, 3) - gain(300, 3) < gain(3400, 1) - gain(300, 1))
})

test('level comparison is non-destructive and float WAV stores every sample', async () => {
  const x = tone(1000, 44100, 12345)
  const y = x.map((v) => v / 4)
  const [dry, wet] = comparisonGains(x, y, 44100)
  assert.equal(wet / dry, 4)
  const bytes = await wav(y, 44100).arrayBuffer()
  const view = new DataView(bytes)
  assert.equal(view.getUint32(24, true), 44100)
  assert.equal(view.getUint16(20, true), 3)
  assert.equal(view.getUint32(44, true), x.length)
  assert.deepEqual(new Float32Array(bytes, 56), y)
})

test('default analogue path has sub-millisecond group delay variation across 300–3400 Hz', () => {
  const s = structuredClone(defaults)
  s.noise.enabled = s.codec.enabled = false
  const probe = new Float32Array(4800)
  probe[800] = 0.001
  const impulse = run(probe, rate, 1995, s)
  const delays: number[] = []
  // Real part of the Fourier transform of t*h(t) divided by H(f).
  for (let hz = 300; hz <= 3400; hz += 25) {
    let a = 0,
      b = 0,
      c = 0,
      d = 0
    impulse.forEach((v, i) => {
      const t = (i - 800) / rate,
        phase = 2 * Math.PI * hz * t
      const real = v * Math.cos(phase),
        imag = v * Math.sin(phase)
      a += real
      b += imag
      c += real * t
      d += imag * t
    })
    delays.push((a * c + b * d) / (a * a + b * b))
  }
  const variation = Math.max(...delays) - Math.min(...delays)
  assert.ok(variation < 0.001, String(variation))
})

test('preamp creates small, level-dependent second and third harmonics', () => {
  const s = structuredClone(defaults)
  for (const k of keys) s[k].enabled = k === 'amp'
  function distortion(amp: number) {
    const y = run(
      tone(500).map((v) => v * amp),
      rate,
      1995,
      s,
    )
    function mag(hz: number) {
      let a = 0,
        b = 0
      for (let i = 2400; i < 7200; i++) {
        const phase = (i * 2 * Math.PI * hz) / rate
        a += y[i] * Math.sin(phase)
        b += y[i] * Math.cos(phase)
      }
      return Math.hypot(a, b)
    }
    return [mag(1000) / mag(500), mag(1500) / mag(500)]
  }
  const soft = distortion(0.5),
    normal = distortion(1)
  for (let i = 0; i < 2; i++) assert.ok(soft[i] > 0 && normal[i] > soft[i] && normal[i] < 0.01)
})

test('receiver IR selection replaces the ear response and bypassing it restores the synthetic path', () => {
  const s = structuredClone(defaults)
  const x = tone(1300)
  const synthetic = run(x)
  s.ear.enabled = false
  const line = run(x, rate, 1995, s)
  assert.notDeepEqual(line, synthetic)
  s.ear.enabled = true
  s.ir.enabled = true
  // The DSP worker hands this exact line signal to OfflineAudioContext.
  assert.deepEqual(line, run(x, rate, 1995, s))
  s.ir.enabled = false
  assert.deepEqual(synthetic, run(x, rate, 1995, s))
})
