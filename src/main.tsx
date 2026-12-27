import { wav } from './wav'
import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import {
  AudioLines,
  ChevronDown,
  CircleHelp,
  Download,
  LockKeyhole,
  Pause,
  Phone,
  Play,
  Repeat2,
  RotateCcw,
  SkipBack,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import '@fontsource-variable/dm-sans/index.css'
import './style.css'
import { Screen } from './Screen'
import { capture, processTake, readAudio, Transport, unlock, type Impulse, type Result } from './audio'
import { defaults, keys, stages, stageName, type Key, type Settings, type Take } from './dsp/model'
import { presets, type Preset } from './dsp/presets'

function Switch({
  checked,
  label,
  change,
  disabled = false,
}: {
  checked: boolean
  label: string
  change: () => void
  disabled?: boolean
}) {
  return (
    <button
      className="switch"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={change}
    >
      <i />
    </button>
  )
}

function Header() {
  return (
    <header>
      <div className="brand">
        <svg width="51" height="48" viewBox="0 0 51 48" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round">
            <path d="M3 22v5m8-13v20m8-28v36m8-31v26m8-21v16m8-12v8" />
          </g>
        </svg>
        <h1>Landline</h1>
      </div>
      <div className="sub">
        Telephone
        <br />
        Simulator
      </div>
      <div className="grille" aria-hidden="true">
        {Array.from({ length: 17 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <div className="power">
        <i />
        Power
      </div>
    </header>
  )
}

function App() {
  const [player] = useState(() => new Transport())
  const [take, setTake] = useState<Take>()
  const [result, setResult] = useState<Result>()
  const [preset, setPreset] = useState<Preset>('british')
  // Retain edits and receiver files separately while comparing handsets.
  const [edits, setEdits] = useState<Partial<Record<Preset, Settings>>>({})
  const [impulses, setImpulses] = useState<Partial<Record<Preset, Impulse>>>({})
  const settings = edits[preset] ?? defaults
  const ir = impulses[preset] ?? null
  const [match, setMatch] = useState(true)
  const [wet, setWet] = useState(true)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState('')
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const [position, setPosition] = useState(0)
  const [loop, setLoop] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [live, setLive] = useState<Take>()
  const [level, setLevel] = useState(0)
  const stop = useRef<Awaited<ReturnType<typeof capture>> | null>(null)
  const guide = useRef<HTMLDialogElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const response = useRef<HTMLInputElement>(null)
  const locked = !!loading || recording
  const basic = preset === 'basic'
  const audio = wet ? result?.wet : take?.data

  useEffect(() => {
    if (!take) return
    setBusy(true)
    let cancel: (() => void) | undefined
    const timer = setTimeout(() => {
      cancel = processTake(
        { ...take, preset, settings, seed: 1995 },
        ir,
        (r) => {
          setResult(r)
          setBusy(false)
        },
        (e) => {
          player.pause()
          setPlaying(false)
          setResult(undefined)
          setBusy(false)
          setError(e)
        },
      )
    }, 85)
    return () => {
      clearTimeout(timer)
      cancel?.()
    }
  }, [take, preset, settings, ir, player])

  useEffect(() => {
    if (take && result) player.update(take, result, wet, match)
  }, [player, take, result, wet, match])

  useEffect(() => {
    if (!playing || !take || !audio) return
    let id: number
    const tick = () => {
      const at = player.position
      setPosition(at)
      if (at >= player.duration && !player.loop) {
        player.pause()
        setPlaying(false)
        setLevel(0)
        return
      }
      const start = Math.round(at * take.rate)
      let v = 0
      for (let i = start; i < Math.min(start + 1024, audio.length); i++)
        v = Math.max(v, Math.abs(audio[i]))
      setLevel(v)
      id = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(id)
  }, [player, playing, take, audio])

  function pause() {
    player.pause()
    setPlaying(false)
    setPosition(player.position)
    setLevel(0)
  }
  async function play() {
    if (playing) return pause()
    await unlock()
    player.play()
    setPlaying(player.playing)
  }
  function seek(t: number) {
    player.seek(t)
    setPosition(player.position)
  }
  function replace(next?: Take) {
    pause()
    player.setTake(next)
    setTake(next)
    setResult(undefined)
    setBusy(!!next)
    setError('')
    setPosition(0)
    setLive(undefined)
  }
  async function endRecording() {
    const finish = stop.current
    if (!finish) return
    stop.current = null
    setLoading('Stopping')
    try {
      replace(await finish())
    } catch (e) {
      setLive(undefined)
      setError(String(e))
      setLevel(0)
      setPosition(0)
    } finally {
      setRecording(false)
      setLoading('')
    }
  }
  async function record() {
    if (recording) return endRecording()
    pause()
    setError('')
    setLoading('Connecting')
    let count = 0
    const history = new Float32Array(240)
    try {
      stop.current = await capture((block, rate) => {
        let max = 0
        for (const v of block) max = Math.max(max, Math.abs(v))
        count += block.length
        history.copyWithin(0, 1)
        history[history.length - 1] = max
        setLive({ data: history.slice(), rate })
        setLevel(max)
        setPosition(count / rate)
      }, endRecording)
      replace()
      setRecording(true)
    } catch (e) {
      setError(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Microphone blocked. Allow microphone access in your browser, or import an audio file.'
          : 'Could not start recording. ' + String(e),
      )
    } finally {
      setLoading('')
    }
  }
  async function load(e: ChangeEvent<HTMLInputElement>, impulse = false) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError('')
    setLoading('Loading')
    try {
      if (!impulse) await unlock()
      const next = await readAudio(file, impulse)
      if (impulse) {
        setImpulses((prev) => ({ ...prev, [preset]: { ...next, name: file.name } }))
        change('ir', true)
      } else replace(next)
    } catch (e) {
      setError('Could not load the file. ' + String(e))
    } finally {
      setLoading('')
    }
  }
  function download() {
    if (!result || !take || busy) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(wav(result.wet, take.rate))
    a.download = presets[preset].file
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 10000)
  }
  function change(key: Key, value: number | boolean) {
    setError('')
    setEdits((prev) => {
      const current = prev[preset] ?? defaults
      const update = typeof value === 'number' ? { value } : { enabled: value }
      return { ...prev, [preset]: { ...current, [key]: { ...current[key], ...update } } }
    })
  }
  const state =
    loading ||
    (recording
      ? 'Recording'
      : busy
        ? 'Processing'
        : playing
          ? 'Playing'
          : take
            ? position >= player.duration
              ? 'Finished'
              : position
                ? 'Paused'
                : 'Ready'
            : 'Standby')
  const unavailable = !result || locked
  return (
    <main>
      <section className="machine">
        <Header />
        <Screen
          state={state}
          data={live?.data ?? audio ?? take?.data}
          rate={live?.rate ?? take?.rate ?? 0}
          duration={player.duration}
          position={position}
          seek={!unavailable ? seek : undefined}
          level={level}
          recording={recording}
        />
        {error && (
          <div role="alert">
            {error}
            <button aria-label="Dismiss" onClick={() => setError('')}>
              <X size={17} />
            </button>
          </div>
        )}
        <div className="transport">
          <button
            className="key record"
            disabled={!!loading}
            onClick={record}
            title={take ? 'Record a new take' : 'Record from microphone'}
          >
            {recording ? (
              <>
                <Square size={15} fill="currentColor" /> Stop
              </>
            ) : (
              <>
                <i /> Record
              </>
            )}
          </button>
          <button
            className="key play"
            disabled={unavailable}
            onClick={play}
            aria-label={playing ? 'Pause' : 'Play'}
            title={playing ? 'Pause' : 'Play'}
          >
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <button
            className="key"
            disabled={unavailable}
            onClick={() => seek(0)}
            aria-label="Rewind"
            title="Back to start"
          >
            <SkipBack size={18} fill="currentColor" />
          </button>
          <button
            className="key"
            disabled={unavailable}
            aria-pressed={loop}
            onClick={() => {
              player.toggleLoop()
              setLoop(player.loop)
            }}
            aria-label="Loop"
            title="Loop"
          >
            <Repeat2 />
          </button>
          <button
            className="key"
            disabled={!take || locked}
            onClick={() => replace()}
            aria-label="Discard"
            title="Discard recording"
          >
            <Trash2 size={19} />
          </button>
          <div className="spacer" />
          <input hidden ref={upload} type="file" accept="audio/*,.wav" onChange={(e) => load(e)} />
          <button
            className="key import"
            disabled={locked}
            onClick={() => upload.current?.click()}
            title="Import audio"
          >
            <Upload size={18} />
            Import
          </button>
          <button className="key export" disabled={unavailable || busy} onClick={download}>
            <Download size={18} />
            Export WAV
          </button>
        </div>
        <div className="controls">
          <div>
            <label htmlFor="preset">Preset</label>
            <div className="key preset">
              {basic ? <AudioLines size={21} /> : <Phone size={19} />}
              <span className="selection" aria-hidden="true">{presets[preset].label}</span>
              <select
                id="preset"
                value={preset}
                onChange={(e) => {
                  setPreset(e.target.value as Preset)
                  setError('')
                }}
              >
                {Object.entries(presets).map(([id, item]) => (
                  <option key={id} value={id}>{item.label}</option>
                ))}
              </select>
              <ChevronDown size={18} />
            </div>
          </div>
          <div>
            <label>Playback</label>
            <div className="ab" role="group" aria-label="Playback">
              {[false, true].map((v) => (
                <button key={String(v)} aria-pressed={wet === v} onClick={() => setWet(v)}>
                  <span>{v ? 'B' : 'A'}</span>
                  {v ? 'Processed' : 'Original'}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="lower">
          <button className="expand" aria-expanded={open} onClick={() => setOpen(!open)}>
            <SlidersHorizontal size={18} /> Signal chain <ChevronDown size={16} />
          </button>
          <div className="match">
            Match loudness{' '}
            <Switch label="Match loudness" checked={match} change={() => setMatch(!match)} />
          </div>
        </div>
        {open && (
          <div className="settings">
            {basic ? (
              <p>
                300 Hz high-pass → 3,400 Hz low-pass. All other stages are bypassed. The original sample
                rate and floating-point precision are preserved.
              </p>
            ) : (
              <>
                <div className="notes">
                  <span>
                    {settings.ir.enabled ? 'Custom receiver impulse' : 'Synthetic handset response'} ·
                    Seed 1995
                  </span>
                  <button
                    onClick={() => {
                      setEdits((prev) => ({ ...prev, [preset]: defaults }))
                      setImpulses((prev) => ({ ...prev, [preset]: undefined }))
                      setError('')
                    }}
                  >
                    <RotateCcw size={14} /> Reset
                  </button>
                </div>
                {keys.map((key, i) => {
                  const [, title, min, max, step, unit] = stages[key]
                  const name = stageName(key, preset)
                  const { enabled, value } = settings[key]
                  const replaced = key === 'ear' && settings.ir.enabled
                  const disabled = replaced || (key === 'ir' && !ir)
                  return (
                    <div className="stage" key={key}>
                      <div className="stageName">
                        <small>{String(i + 1).padStart(2, '0')}</small>
                        <Switch
                          checked={enabled && !disabled}
                          label={name}
                          change={() => change(key, !enabled)}
                          disabled={disabled}
                        />
                        {name}
                      </div>
                      {key === 'ir' && (
                        <div className="ir">
                          <input
                            hidden
                            ref={response}
                            type="file"
                            accept=".wav,audio/wav"
                            onChange={(e) => load(e, true)}
                          />
                          <button
                            className="key"
                            disabled={locked}
                            onClick={() => response.current?.click()}
                          >
                            Load WAV
                          </button>
                          <span>{ir?.name || 'Replaces the receiver model'}</span>
                        </div>
                      )}
                      {replaced ? (
                        <span>Replaced by custom IR</span>
                      ) : (
                        !disabled && (
                          <div className="param">
                            <span>{title}</span>
                            <input
                              aria-label={name + ' ' + title}
                              type="range"
                              {...{ min, max, step, value }}
                              disabled={!enabled}
                              onChange={(e) => change(key, e.target.valueAsNumber)}
                            />
                            <output>
                              {value} {unit}
                            </output>
                          </div>
                        )
                      )}
                    </div>
                  )
                })}
              </>
            )}
          </div>
        )}
      </section>
      <footer>
        <span>
          <LockKeyhole size={14} />
          Audio stays on this device
        </span>
        <button onClick={() => guide.current?.showModal()}>
          <CircleHelp size={16} />
          How to use
        </button>
      </footer>
      <dialog ref={guide}>
        <button aria-label="Close" className="close" onClick={() => guide.current?.close()}>
          <X size={20} />
        </button>
        <h2>Using Landline</h2>
        <p>
          <b>Record</b> a voice close to the microphone, then press <b>Stop</b>. You can also import a
          local audio file. A new take replaces the previous one.
        </p>
        <p>
          Press <b>Play</b> and switch between <b>A</b> and <b>B</b> while listening. Drag across the
          waveform to seek. Enable loop to repeat a take.
        </p>
        <p>
          The American handset uses μ-law and 60 Hz mains. The vintage rotary handset uses a carbon
          microphone on a 1990s British line. Choose the basic filter for a bandwidth-only comparison.
          Each handset keeps its own settings until you close the page. Open{' '}
          <b>Signal chain</b> to bypass or adjust individual stages. A custom WAV impulse should capture
          only the receiver, up to two seconds.
        </p>
        <p>
          <b>Export WAV</b> always saves the processed version as mono 32-bit float. Match loudness only
          affects listening. Closing the page clears the recording.
        </p>
      </dialog>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
