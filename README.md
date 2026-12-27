# Landline

A local voice recorder and offline telephone simulator built with React, TypeScript, Vite and Web Audio. British Landline remains the default.

| Preset | Handset | Network | Mains |
| --- | --- | --- | --- |
| British Landline (1995) | Electret microphone and moving-coil receiver | G.711 A-law at 8 kHz | 50 Hz |
| American Landline (1995) | Same electret and moving-coil model | G.711 μ-law at 8 kHz | 60 Hz |
| Vintage Rotary Telephone (1960s–1970s) | British carbon granule microphone and rocking-armature receiver | 1990s British network, G.711 A-law at 8 kHz | 50 Hz |
| Basic Band-Pass Filter | No transducer simulation | 300–3,400 Hz filters at the take's rate | None |

## Run

Use Node.js 22.12 or newer. From the project directory, run

```sh
npm install
npm run dev
```

Open the localhost address Vite prints. Use a current desktop browser with Web Audio, AudioWorklet and Web Workers. Microphone access needs permission and a secure context such as localhost. No backend, account, external fonts, analytics, remote audio assets or audio uploads are used. Recordings and imported responses live in memory for this session.

`npm run build` type-checks and builds both the normal static site in `dist/` and a self-contained `dist/Landline.html`. The latter embeds the worker, capture processor, fonts and styles. Browser restrictions on microphone or worker access from a local file vary. Use localhost for recording if needed. `npm run preview` serves the production version locally.

## Listen and compare

1. Press **Record**, allow microphone access and speak at a consistent distance. Avoid clipping at the microphone. Press **Stop** or use **Import** to open a local recording.
2. Press **Play** and switch between **A Original** and **B Processed**. Drag across the waveform to seek. The skip-back button returns to the start. Loop repeats the entire take.
3. Keep **B** selected and change the preset to compare the complete path with the two-filter baseline. The previous render plays until the new one is ready. **Match loudness** affects monitoring only.
4. Expand **Signal chain** on any of the three telephone presets to adjust or bypass individual stages. Disable the receiver for an approximation of a line recording. Each handset remembers its own edits and custom receiver impulse for the session. **Reset** restores only the selected handset and clears its imported response.
5. **Export WAV** saves B as mono IEEE float32 WAV at the take's working rate, even while monitoring A. Export before discarding, starting another take, importing another recording or closing the page. The app keeps one take at a time.

For a useful listening test, record a sentence containing vowels, sibilants and plosives, plus a quiet pause. Compare the body of the vowels, clarity of the consonants and the sound between words. A clean connection should have very little audible interference. Headphones help isolate the simulation from the room.

## What is being modelled

The listener hears the remote caller through an ordinary domestic handset, two analogue subscriber loops and one digital PCM channel. This is a **synthetic representative model**. No sufficiently documented, redistributable measured response for a matching British handset was identified. It does not claim to reproduce a particular BT model or to meet terminal certification requirements.

For the two 1995 handsets, the closest design constraints are the relative sensitivity masks in ETSI TBR 38. A mask gives acceptable bounds across a population of telephones. It cannot determine a unique frequency response, absolute gain, distortion curve or ear seal. The 1998 and 1999 references are near-period evidence. Filter frequencies, damping, distortion, noise mix and loop lengths are modelling choices.

## Architecture

- `src/capture.worklet.js` averages available channels into float PCM, transfers 2,048-sample blocks and flushes the final partial block. No audio is routed back to the caller. `src/audio.ts` requests mono at an ideal 48 kHz with AGC, noise suppression and echo cancellation off. It uses the AudioContext's actual rate, falling back to ScriptProcessor where AudioWorklet is unavailable. Audio hardware and the OS can still resample or apply processing.
- `src/main.tsx` owns the untouched mono take, comparison state, stage settings and render lifecycle. `src/Screen.tsx` displays block peaks while recording and a seekable waveform afterwards. Meters show signal peaks before monitor gain.
- `src/render.worker.ts` processes a copy of the dry buffer. Edits debounce for 85 ms and cancel obsolete workers. The signal path uses Float32Array samples with double-precision filter state and accumulators. `src/dsp/model.ts` defines the control ranges, defaults and stage order. `src/dsp/filters.ts` contains the filter sections and cable model. `src/dsp/codec.ts` implements PCM conversion, encoding and decoding.
- `src/audio.ts` schedules two AudioBufferSourceNodes against one clock, with 12 ms gain ramps for A/B. A replacement render starts at the current playhead while the previous one fades out. OfflineAudioContext handles file decoding and optional receiver convolution. `src/wav.ts` writes the RIFF, format, fact and data chunks directly.

### American Landline (1995)

The two 1995 handsets share their acoustic sections, nonlinearities, local loops and phase behaviour. I found no reliable paired measurements that justify a separate US handset EQ. With the codec and electrical noise bypassed, identical settings produce sample-identical output.

The American exchange uses G.711 μ-law. The encoder shifts signed PCM to 14-bit units before taking the magnitude, adds a 33-unit bias, selects the logarithmic segment and interval and complements the transmitted bits. Both signed zero codewords reconstruct to zero. The same band-limited converters serve both laws. The two mains sources and all their harmonics follow the selected region.

### Vintage Rotary Telephone (1960s–1970s)

The handset is modelled after a 706/746-style instrument still in use in Britain in the 1990s. The date describes the handset. Both local loops, the PCM link and the receiver are active. There is no dial pulse sound.

- **Diaphragm and mouthpiece.** The Post Office account of the No. 16 transmitter reports a sensitivity peak around 1.3 kHz and a dip between 2 and 2.5 kHz. The model uses a 1.3 kHz peak, a 2.26 kHz trough, reduced bass and an earlier acoustic roll-off. A separate sending EQ keeps the carbon capsule's midrange from being emphasised twice.
- **Granule pressure.** At 2× the working rate, a rectified envelope with 2 ms attack and 35 ms release controls a smooth sensitivity curve. Very quiet signals lose up to about 10 dB, without a gate. A biased tanh transfer creates predominantly second-order distortion at normal speech levels. A lower-drive transmission circuit leaves the stronger nonlinearity to the carbon capsule.
- **Resistance fluctuations.** Separate seeded random streams model slow sensitivity drift (85 ms smoothing, about 2.2% RMS) and fast, coloured contact noise scaled by diaphragm activity. The noise trim controls the latter and the electrical sources. Bypassing the microphone removes the sensitivity variation. Hiss and hum use 4 dB higher nominal drive than the modern British model, with the same rare impulse rate.
- **Receiver.** Damped resonances near 820 Hz, 1.59 kHz and 2.66 kHz, followed by an excursion nonlinearity, approximate a rocking-armature earpiece. The resonant filters supply short transient tails. A receiver-only WAV replaces this stage just as on the electret presets.

The exact gains, Q values, response times and noise levels are synthetic tuning choices. No measured 706 or 746 impulse is bundled. See `src/dsp/rotary.ts` for these sections and `src/dsp/presets.ts` for each handset's network and export settings.

### British Landline (1995) signal path

| Stage | Implementation and assumptions |
| --- | --- |
| Input | A 15 Hz DC blocker and a single gain for the whole take. The target is −21 dBFS active RMS, capped at 16× gain and 0.69 peak. Frames of 20 ms within 25 dB of the strongest frame contribute to the estimate. This changes no frame's gain independently. |
| Electret transmitter | A damped low-frequency roll-off, a small recess near 780 Hz, housing resonance at 2.86 kHz and low-pass around 3.98 kHz approximate the port and front volume. A weak biased tanh curve reduces sensitivity slightly on peaks. |
| Preamplifier | A second biased tanh stage, normalised for unity small-signal slope, generates level-dependent even and odd harmonics and intermodulation. A 22 Hz coupling filter rejects bias. Microphone, preamp and receiver nonlinearities each use 2× windowed-sinc interpolation and decimation. No automatic speech compression. |
| Sending loop | 1.4 km of unloaded copper. Four symmetric RC T sections use 178 Ω/km loop resistance, 50 nF/km and 600 Ω end impedances. This approximates 0.5 mm copper. Even and odd conductance modes yield four poles, transformed with the bilinear transform. Static loss is 1200 / (1200 + 178 × km) relative to a zero-length connection. Inductance, leakage and complex termination networks are omitted. |
| Noise | Independent xorshift32 streams derived from seed 1995 add lightly coloured mic and preamp noise, line hiss, 50 Hz interference, harmonics, buzz and rare decaying impulses. Injection happens at the relevant stage, including a smaller contribution on the receive loop. The noise trim controls all sources. No separate quantisation noise is mixed in. |
| Sending response and channel | Cascaded biquads distribute the nominal 300–3,400 Hz bandwidth across both handsets and the channel. The sending EQ rises through the upper midrange with a broad 4.4 dB presence peak at 1.84 kHz and smaller features. The model separates the physical mic port from the electrical sending EQ. |
| Phase | The causal IIR sections retain their intrinsic phase. One all-pass section at 3.5 kHz, Q 1.15, adds about 0.08–0.22 ms across the band. The low-frequency poles already create extra group delay near 300 Hz. G.712 channel limits inform the design and are not treated as an exact end-to-end delay curve. |
| Digital exchange | A centred Blackman–Harris windowed-sinc FIR with 3.7 kHz cutoff converts to exactly 8,000 samples/s. The kernel extends 10 ms on each side, with cached fractional phases. A single headroom pad protects the converter. Each sample is mapped to signed linear PCM units, segmented into an 8-bit G.711 A-law codeword, decoded at its interval midpoint, reconstructed with the same band-limited design and returned to the original rate. No generic bitcrusher. |
| Receiving loop and earpiece | A second 1.2 km RC loop feeds a moving-coil approximation. Damped resonances around 565 Hz, 1.59 kHz and 2.97 kHz, intervening troughs, low-frequency leakage, fourth-order acoustic roll-off and a weak excursion nonlinearity represent the diaphragm, plastic enclosure and ear cavity. |
| Optional custom impulse | **Load WAV** accepts a receiver-only response up to two seconds. Channels are averaged, resampled when needed and normalised to unit energy. OfflineAudioContext runs a ConvolverNode with browser normalisation disabled. The strongest tap sets the alignment point. **This replaces the complete synthetic receiver**, including its nonlinearity. Use trim for gain calibration. A whole-call IR would duplicate upstream effects. The app cannot verify an imported IR's provenance. |
| Optional reflection | Off by default. A single inverted, band-shaped copy at 2.8 ms and −52 dB approximates a weak hybrid mismatch. No sidetone, reverb, packet loss, jitter or tape effects. |
| Output | A small-signal probe through the linear stages estimates the bulk delay in samples. The render pads the tail and advances by the probe peak. Centred FIR conversion has no bulk delay. The original sample count is retained. A fixed attenuation, only when necessary, keeps sample peaks at or below −1 dBFS by default. Relative phase, dispersion and transient changes remain. |

**Basic Band-Pass Filter** runs only a second-order Butterworth high-pass at 300 Hz and a second-order Butterworth low-pass at 3,400 Hz. It bypasses the telephone path completely, including gain staging, noise, codec, time shift and limiter. Natural IIR phase remains. The float WAV can represent peaks above unity on very hot imports. Playback applies a protective trim to any preset when necessary.

**Loudness matching** estimates active RMS after light perceptual weighting, with up to 8× wet gain and a shared peak safety trim. It is an A/B listening aid, not calibrated LUFS or a telephone loudness rating. For accurate level comparisons, disable it.

## Validation

```sh
npm test
npm run test:app
```

The DSP suite checks independent A-law and μ-law reference digests, regional mains harmonics, carbon sensitivity and noise, conversion, sample counts, impulse alignment, group delay, distortion, seeded noise, cable losses, bypass, IR replacement, the basic preset and float WAV output. The app smoke test runs the built React bundle, worklet and render worker in a simulated DOM with Web Audio device doubles. It exercises repeated capture, stop, playback, A/B, looping, preset changes, seeking, export, discard, file import and the custom impulse handoff. Native capture, speaker playback, browser convolution and subjective handset realism require a live browser and listening test.

Representative numerical checks at 48 kHz. Unless specified, measurements use the British Landline defaults.

| Check | Result |
| --- | --- |
| A-law and μ-law conversion | For each law, all 65,536 signed 16-bit inputs and 256 decoded codewords match CPython audioop. FFmpeg independently agrees on every decoded value. |
| Sending and receiving masks | Sampled TBR 38 tables 1 and 2 against the separate synthetic linear paths at 22 frequencies from 100 Hz to 8 kHz. Relative zeros use −3 dB sending and −1.5 dB receiving offsets. These are numerical checks without artificial-mouth or artificial-ear calibration. |
| Quiet input | Approximately −68 dBFS RMS on a silent take, around 43 dB below a processed 1 kHz test tone. Real speech, ambient noise and input gain change this ratio. |
| Converter | Tests at 44.1, 48 and 96 kHz check 3.4 kHz transmission and rejection at 4.03, 5.1, 7.3 and 11.3 kHz. |
| Group delay | Under 1 ms of variation on a 25 Hz grid from 300 to 3,400 Hz for the small-signal path with noise and codec bypassed. |
| Relative response | Separate −21 dBFS RMS tones at 300, 1,000, 2,000 and 3,400 Hz give approximately −5.9, 0, +4.1 and −2.4 dB relative to the 1 kHz result. |

Additional measurements from synthetic test signals at 48 kHz, before loudness matching

| Check | Result |
| --- | --- |
| 1995 regional comparison | With a 0.125-peak sine, the fundamental levels differ by less than 0.25 dB at the sampled frequencies from 300 to 3,400 Hz. |
| Rotary microphone alone | For a 400 Hz sine, increasing peak amplitude from 0.002 to 0.125 raises sensitivity by about 8 dB. At 0.125 peak the second harmonic is about 30 dB below the fundamental. The third is about 63 dB below. |
| Rotary end-to-end response | At equal input level, the 1.3 kHz fundamental is about 8 dB stronger than 2.25 kHz and 16 dB stronger than 3.4 kHz. |
| Idle noise | One second of digital silence gives about −68 dBFS RMS for British, −67 dBFS for American and −65 dBFS for rotary. |

Reference digests in the tests are generated from the complete ordered input ramp and codebook using little-endian PCM. No Python or FFmpeg installation is required to run the tests.

### Limitations

- The microphone, mouth position, room, existing gain control and playback headphones remain part of what you hear. The model does not invert an unknown recording setup. Very quiet recordings may reach the input gain cap.
- Conventional WAV files with a leading format chunk retain their rate from 8 to 96 kHz. Other supported files use the browser's decoder at 48 kHz. Already compressed or narrowband material cannot recover missing detail.
- Offline renders retain several full-length buffers. The design favours voice takes over hours of audio. A preset change on a long recording may finish after playback ends. Playback and IR alignment compensate bulk delay, not the phase of each frequency. The output ceiling is sample-peak based, not a true-peak limiter.
- Bypassing stages or changing levels can move the model outside its nominal response. The 1995 label describes the listening scenario, not a recovered 1995 measurement.

## Technical references

- [ETSI TBR 38, May 1998](https://www.etsi.org/deliver/etsi_tbr/001_099/038/01_60/tbr_038e01p.pdf), clauses 4.2.1.1 and 4.2.1.2, tables 1 and 2. Relative handset sensitivity constraints and high-frequency rejection.
- [ITU-T G.711](https://www.itu.int/rec/T-REC-G.711). A-law and μ-law PCM codewords and reconstruction.
- [ITU-T G.712, November 1996](https://www.itu.int/rec/T-REC-G.712-199611-S/en), section 8.2, figures 6–9. Group delay relative to the passband minimum.
- [R. Cross, Telephone Handset Design, Institute of Acoustics, 1999](https://www.ioa.org.uk/system/files/proceedings/r_cross_telephone_handset_design.pdf), particularly the discussion of electret microphones, entry ports and receiver designs.
- [ETSI ETR 250, July 1996](https://www.etsi.org/deliver/etsi_etr/200_299/250/01_60/etr_250e01p.pdf), annex A.3–A.4. Unloaded subscriber cable parameters and termination examples.
- [Post Office Electrical Engineers’ Journal, Transmitter-Inset No. 16, 1965](https://britishtelephones.com/transinset16.htm). The design and performance sections describe the carbon chamber, mouthpiece filtering, sensitivity variations and measured response features.
- [Science Museum Group, Post Office 706 telephone](https://collection.sciencemuseumgroup.org.uk/objects/co33541/post-office-706-telephone-1958-1960-telephone) and [GEC 746 data sheet](https://www.britishtelephones.com/gec/gec746.htm). Historical context for the rocking-armature receiver.
