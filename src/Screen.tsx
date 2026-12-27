import { useMemo } from 'react'

function clock(t: number) {
  const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
  return pad(t / 60) + ':' + pad(t % 60) + '.' + pad((t * 100) % 100)
}

// Original monochrome LCD artwork. Staggered keys follow the sloped face.
function Telephone() {
  return (
    <svg
      className="telephone"
      viewBox="0 0 184 87"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinejoin="round"
    >
      <defs>
        <pattern id="dots" width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0h2v2H0zM2 2h2v2H2z" stroke="none" fill="currentColor" />
        </pattern>
        <pattern id="shade" width="3" height="3" patternUnits="userSpaceOnUse">
          <path d="M0 0h1v1H0z" fill="currentColor" stroke="none" />
        </pattern>
      </defs>
      <path d="M60 65H46q-6 0-6 5t6 6h4" />
      {Array.from({ length: 9 }, (_, i) => (
        <path
          key={i}
          d="M0 0c-3-1-2-10 1-10s4 9 1 10"
          transform={'translate(' + (51 + i * 4) + ' 82) skewX(-12)'}
          strokeWidth="1.5"
        />
      ))}
      <path d="M85 78h48q6 0 6-4v-3" />
      <path d="M51 60l13-27h64l16 26v10l-8 3H58l-7-3Z" fill="url(#dots)" />
      <path d="M51 59l14-27h60l14 27-3 5H54Z" fill="#162e29" />
      <path d="M54 59l12-24h57l12 24Z" fill="url(#shade)" strokeWidth="1" />
      <path d="M71 38h45l8 20H63Z" fill="#162e29" strokeWidth="1.3" />
      {Array.from({ length: 12 }, (_, i) => {
        const row = Math.floor(i / 3)
        return (
          <path
            key={i}
            d="M0 0h9l.4 2.6H-.4z"
            fill="currentColor"
            stroke="none"
            transform={'translate(' + (89 + ((i % 3) - 1) * (12 + row)) + ' ' + (40 + 4.7 * row) + ')'}
          />
        )
      })}
      <path d="M67 33v-9h51v9" fill="url(#dots)" />
      <path
        d="M47 30l2-11 6-6 17-4h42l18 4 7 6 2 11-3 5-19 2-5-4-3-10H76l-3 10-5 4-18-2Z"
        fill="#162e29"
      />
      <path
        d="M48 26l20 2 6-6 5-3h30l6 3 5 6 20-2-1 7-20 3-4-3-4-10H76l-4 10-4 3-19-3z"
        fill="url(#dots)"
        strokeWidth="1.4"
      />
      <path d="M52 20l6-5 15-3h39l16 3 7 5" strokeWidth="1.5" />
      <path d="M40 13l-7-5m4 13-10-2m11 10-9 3m119-19 7-5m-4 13 10-2m-11 10 9 3" strokeWidth="2.8" />
    </svg>
  )
}

function Idle() {
  return (
    <div className="idle">
      <div className="art">
        {[0, 1].map((i) => (
          <svg className={'trace t' + i} key={i} viewBox="0 0 265 70" preserveAspectRatio="none">
            <path
              d="M0 35h98l4-4 5 9 4-5h20l5-10 6 20 6-35 5 54 6-43 5 21 5-7h19l5-6 5 10 5-4h62"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ))}
        <Telephone />
      </div>
      <strong>Ready to record</strong>
    </div>
  )
}

function Wave({
  data,
  position,
  duration,
  seek,
}: {
  data: Float32Array
  position: number
  duration: number
  seek?: (n: number) => void
}) {
  const path = useMemo(() => {
    let d = '',
      max = 0.025
    const samples = Array.from({ length: 480 }, (_, i) => {
      const end = Math.ceil(((i + 1) * data.length) / 480)
      let p = 0
      for (let j = Math.floor((i * data.length) / 480); j < end; j++) p = Math.max(p, Math.abs(data[j]))
      max = Math.max(max, p)
      return p
    })
    samples.forEach((p, i) => {
      const h = Math.max(0.8, (p * 56) / max)
      d += 'M' + (i * 2 + 1) + ' ' + (60 - h) + 'v' + 2 * h
    })
    return d
  }, [data])
  const fraction = position / duration || 0
  return (
    <div className="wave">
      <svg viewBox="0 0 960 120" preserveAspectRatio="none">
        <defs>
          <clipPath id="progress">
            <rect width={fraction * 960} height="120" />
          </clipPath>
        </defs>
        <path d={path} stroke="currentColor" strokeWidth="1.4" opacity={seek ? 0.5 : 1} />
        {seek && <path d={path} stroke="currentColor" strokeWidth="1.4" clipPath="url(#progress)" />}
      </svg>
      {seek && (
        <>
          <div className="cursor" style={{ left: fraction * 100 + '%' }} />
          <input
            aria-label="Seek"
            type="range"
            step="any"
            min={0}
            max={duration}
            value={position}
            onChange={(e) => seek(e.target.valueAsNumber)}
          />
        </>
      )}
    </div>
  )
}

type Display = {
  state: string
  data?: Float32Array
  duration: number
  position: number
  seek?: (n: number) => void
  rate: number
  level: number
  recording: boolean
}
export function Screen({ state, data, duration, position, seek, rate, level, recording }: Display) {
  const lit = Math.min(100, Math.max(0, 100 + (20 * Math.log10(level)) / 0.6))
  return (
    <div className="bezel">
      <div className="screen">
        <div className="readouts">
          <div className={'status' + (recording ? ' red' : '')} role="status">
            <i />
            {state}
          </div>
          {rate > 0 && <span>{rate / 1000} kHz · mono</span>}
          <div className="timer">
            {clock(position)}
            {duration > 0 && <small> / {clock(duration)}</small>}
          </div>
        </div>
        {data ? <Wave {...{ data, position, duration, seek }} /> : <Idle />}
        <div className="meter">
          <div className="strips">
            <div style={{ width: lit + '%' }} />
          </div>
          <div className="scale">
            {[-60, -48, -36, -24, -12, 0].map((n) => (
              <span key={n}>{n}</span>
            ))}
            <b>dB</b>
          </div>
        </div>
      </div>
    </div>
  )
}
