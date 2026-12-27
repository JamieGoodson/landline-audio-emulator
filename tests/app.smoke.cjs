const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict')
const { JSDOM } = require('jsdom')
const dom = new JSDOM(fs.readFileSync('dist/Landline.html', 'utf8'), {
  runScripts: 'outside-only',
  pretendToBeVisual: true,
})
const w = dom.window,
  d = w.document
const urls = new Map()
let ctx,
  writer,
  downloaded,
  filename,
  closed = 0,
  processor,
  loads = 0
w.Blob = Blob
w.URL.createObjectURL = (b) => {
  const id = 'blob:test-' + urls.size
  urls.set(id, b)
  return id
}
w.URL.revokeObjectURL = () => {}
w.HTMLAnchorElement.prototype.click = function () {
  filename = this.download
  downloaded = urls.get(this.getAttribute('href'))
}
w.Worker = class {
  constructor(url) {
    this.ready = urls
      .get(url)
      .text()
      .then((src) => {
        const worker = {
          postMessage: (data) => this.onmessage({ data }),
          URL: { revokeObjectURL() {} },
          location: { href: 'blob:x' },
        }
        worker.self = worker
        vm.runInNewContext(src, worker)
        return worker
      })
  }
  addEventListener() {}
  async postMessage(req) {
    const worker = await this.ready
    worker.onmessage({ data: req })
  }
  terminate() {}
}
w.navigator.mediaDevices = {
  getUserMedia: async ({ audio }) => {
    assert(!audio.autoGainControl && !audio.echoCancellation && !audio.noiseSuppression)
    return {
      getTracks: () => [
        {
          stop() {
            closed++
          },
        },
      ],
      getAudioTracks: () => [{}],
    }
  },
}
class NodeMock {
  connect(next) {
    return next
  }
  disconnect() {}
  start(...args) {
    this.args = args
  }
  stop() {}
}
w.AudioContext = class {
  currentTime = 0
  sampleRate = 48000
  constructor() {
    ctx = this
  }
  audioWorklet = {
    addModule: async (url) => {
      loads++
      vm.runInNewContext(await urls.get(url).text(), {
        registerProcessor(key, fn) {
          processor = fn
        },
        AudioWorkletProcessor: class {
          port = {}
        },
      })
    },
  }
  resume() {}
  createMediaStreamSource() {
    return new NodeMock()
  }
  createGain() {
    return Object.assign(new NodeMock(), {
      gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelAndHoldAtTime() {} },
    })
  }
  createBufferSource() {
    return new NodeMock()
  }
  createBuffer(ch, n, fs) {
    const x = new Float32Array(n)
    return { duration: n / fs, getChannelData: () => x }
  }
}
w.AudioWorkletNode = class extends NodeMock {
  constructor() {
    super()
    writer = new processor()
    this.port = { postMessage: () => writer.port.onmessage() }
    writer.port.postMessage = (data) => this.port.onmessage({ data })
  }
}
// Unit doubles for decodeAudioData and a delayed unit impulse. This exercises
// the cross-thread handoff and time alignment without native audio hardware.
let convolved = 0
w.OfflineAudioContext = class {
  constructor(ch, n, fs) {
    this.length = n
    this.rate = fs
  }
  decodeAudioData(bytes) {
    const x = new Float32Array(bytes, 56)
    return {
      duration: x.length / this.rate,
      numberOfChannels: 1,
      length: x.length,
      getChannelData: () => x,
    }
  }
  createBuffer(...args) {
    return ctx.createBuffer(...args)
  }
  createBufferSource() {
    return (this.source = new NodeMock())
  }
  createConvolver() {
    return (this.conv = new NodeMock())
  }
  startRendering() {
    assert.equal(this.conv.normalize, false)
    assert.deepEqual([...this.conv.buffer.getChannelData(0)], [0, 1, 0])
    const y = new Float32Array(this.length)
    y.set(this.source.buffer.getChannelData(0), 1)
    convolved++
    return { getChannelData: () => y }
  }
}
async function loadFile(selector, file) {
  const input = d.querySelector(selector)
  Object.defineProperty(input, 'files', { value: [file] })
  input.dispatchEvent(new w.Event('change', { bubbles: true }))
  await untilReady()
  assert.equal(status(), 'Ready')
  assert(!d.querySelector('[role=alert]'))
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const btn = (s) =>
  [...d.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === s || b.textContent.trim() === s,
  )
async function click(s) {
  const b = btn(s)
  assert(b && !b.disabled, 'missing ' + s)
  b.click()
  await wait(20)
}
const status = () => d.querySelector('.status').textContent
async function untilReady(expected = "Ready") {
  await wait(120)
  for (let i = 0; i < 150 && status() !== expected && !d.querySelector('[role=alert]'); i++)
    await wait(40)
}
async function changePreset(name, expected) {
  const select = d.querySelector('select')
  select.value = name
  select.dispatchEvent(new w.Event('change', { bubbles: true }))
  await untilReady(expected)
  assert.equal(status(), expected)
  assert.equal(d.querySelector('.selection').textContent, select.selectedOptions[0].textContent)
}
async function check() {
  w.eval(d.querySelector('script').textContent)
  await wait(50)
  assert.equal(status(), 'Standby')
  await click('Signal chain')
  assert.equal(d.querySelectorAll('.stage').length, 13)
  assert.deepEqual([...d.querySelectorAll('option')].map(o => o.value), ['british', 'american', 'rotary', 'basic'])
  assert.equal(d.querySelector('select').value, 'british')
  for (let pass = 0; pass < 2; pass++) {
    await click('Record')
    assert.equal(status(), 'Recording')
    for (let i = 0; i < 500; i++)
      writer.process([
        [Float32Array.from({ length: 128 }, (_, j) => Math.sin((128 * i + j) * 0.09) * 0.12)],
      ])
    await click('Stop')
    await untilReady()
    assert.equal(status(), 'Ready')
    await click('Play')
    ctx.currentTime += 0.35
    await wait(50)
    await click('AOriginal')
    await click('Loop')
    await click('BProcessed')
    if (pass === 0) {
      await changePreset('american', 'Playing')
      assert(btn('G.711 μ-law · 8 kHz') && btn('Electrical noise · 60 Hz'))
      await click('Export WAV')
      assert.equal(filename, 'american-landline-1995.wav')
      const american = Buffer.from(await downloaded.arrayBuffer())
      await changePreset('rotary', 'Playing')
      assert(btn('G.711 A-law · 8 kHz') && btn('Electrical noise · 50 Hz'))
      assert(btn('Carbon granule microphone') && btn('Rocking-armature receiver'))
      await click('Export WAV')
      assert.equal(filename, 'vintage-rotary-telephone.wav')
      assert.equal(downloaded.size, american.length)
      assert(!american.equals(Buffer.from(await downloaded.arrayBuffer())))
    }
    await changePreset('basic', 'Playing')
    await click('Pause')
    assert(d.querySelector('.timer').textContent.startsWith('00:00.3'))
    const slider = d.querySelector('[aria-label="Seek"]')
    Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(slider, '0.75')
    slider.dispatchEvent(new w.Event('input', { bubbles: true }))
    await wait(20)
    assert(d.querySelector('.timer').textContent.startsWith('00:00.75'))
    await click('Rewind')
    assert(d.querySelector('.timer').textContent.startsWith('00:00.00'))
    await click('Export WAV')
    assert.equal(downloaded.size, 64000 * 4 + 56)
    await click('Discard')
    assert.equal(status(), 'Standby')
  }
  await changePreset('rotary', 'Standby')
  await loadFile('input[accept="audio/*,.wav"]', downloaded)
  const bytes = (await downloaded.arrayBuffer()).slice(0, 68)
  new Float32Array(bytes, 56).set([0, 1, 0])
  await loadFile('input[accept=".wav,audio/wav"]', { name: 'unit.wav', arrayBuffer: async () => bytes })
  assert.equal(convolved, 1)
  assert.equal(btn('Rocking-armature receiver').disabled, true)
  await changePreset('american', 'Ready')
  assert.equal(btn('Moving-coil receiver').disabled, false)
  assert.equal(convolved, 1)
  await changePreset('rotary', 'Ready')
  assert.equal(btn('Rocking-armature receiver').disabled, true)
  assert.equal(convolved, 2)
  await click('Export WAV')
  assert.equal(downloaded.size, 64000 * 4 + 56)
  await click('Reset')
  assert.equal(btn('Rocking-armature receiver').disabled, false)
  await click('Discard')
  assert.equal(loads, 1)
  assert.equal(closed, 2)
  console.log(
    'PASS: simulated devices, two takes, real worklet, DSP worker, React, all four presets, playback, switching, export, discard, custom IR',
  )
}
check()
  .catch((e) => {
    console.log(d.querySelector('[role=alert]')?.textContent, e.message, e.stack.slice(-500))
    process.exitCode = 1
  })
  .finally(() => w.close())
