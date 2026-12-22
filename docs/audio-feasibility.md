# Audio capture feasibility (issue 12)

**Verdict: Electron's built-in APIs are enough. No native helper is needed for V1.** On this PC the microphone
(`getUserMedia`) and Windows system audio (`getDisplayMedia` answered with `audio: 'loopback'`) both delivered
16 kHz mono PCM16 frames of 20 ms to the main process, alone and together, for 10 minutes with no dropped frame and
about 0.1 % CPU. A native helper would only be worth reconsidering for the cases listed under "Not covered".

## Where this was measured
| | |
|---|---|
| Date | 2026-12-22 |
| Windows | 11 Home, build 26300 (Windows 10 not tested) |
| Electron | 45.8.2, unpackaged build run with `.` (same code as the packaged app) |
| Microphones | 3 entries listed by `enumerateDevices` (Windows adds "default" and "communications" aliases; names are not recorded here) |
| Method | `scripts/measure-audio.mjs` drives the app through the `audio:*` IPC channels and reads the numbers `src/main/audio-probe.ts` writes. The probe keeps only counts, loudness, a 440 Hz level and timing. It never writes audio, and it does nothing in a packaged app |
| Test tone | A 440 Hz sine WAV played in a loop through the default output (`System.Media.SoundPlayer`) |

## What was built
- Hidden `BrowserWindow` (`show: false`, sandbox, context isolation, its own `partition: 'capture'` session), page in
  `src/capture/`, loaded through `app://` with the app CSP plus `worker-src 'self'`.
- AudioWorklet `pcm-worklet.ts` using `src/shared/pcm.ts`: averages the channels to mono, resamples to 16 kHz with a
  box filter, converts to PCM16 little-endian, posts 320-sample frames. The page stamps each frame with the wall-clock
  time of its last sample and a sequence number and sends it to main (`audio-capture:frame`, exactly 640 bytes).
- `AudioCaptureService` (`src/services/audio/`): start, stop, pause, resume per source, microphone list, a queue of
  250 frames (5 s) per source with the oldest dropped first, sequence gaps counted as dropped.

## Results
Frames per source are 50 per second. "Latency" is the time from the frame's timestamp to its receipt in main, so it
includes the AudioWorklet buffer (the page's timestamp is taken at the end of the frame) and the IPC hop, not the
operating system's capture buffer.

| Run | Seconds | Frames received (mic / system) | Dropped | Latency avg / p95 / max (ms) |
|---|---|---|---|---|
| Idle, no capture | 15 | 0 / 0 | - | - |
| Microphone alone | 30 | 1498 / - | 0 | 2.3 / 2.7 / 4.7 |
| Loopback alone | 30 | - / 1497 | 0 | 2.8 / 3.7 / 8.0 |
| Loopback alone, with test tone | 30 | - / 1498 | 0 | 2.2 / 2.7 / 4.7 |
| Both, with test tone | 30 | 1557 / 1499 | 0 / 0 | mic 15.8 / 2.7 / 910.7, system 2.6 / 2.7 / 3.7 |
| **Both, 10 minutes** | 600 | 30060 / 29997 | **0 / 0** | mic 3.2 / 2.7 / 1000.7, system 2.3 / 2.7 / 9.7 |

(Frames received were read about 1.5 s after the end of the timed period, so they are slightly above 50 x seconds.)

CPU and memory of the processes (Electron's `app.getAppMetrics()`, one sample per second; CPU is the percentage
Electron reports per process; start is the 5th second, end the last second of the run):

| Run | Main CPU avg / max | Main memory start to end | Capture window CPU avg / max | Capture window memory start to end | Audio service process CPU avg |
|---|---|---|---|---|---|
| Idle | 0.02 / 0.05 % | 123 to 123 MB | - | - | 0.00 % |
| Mic alone, 30 s | 0.10 / 0.34 % | 131 to 127 MB | 0.01 / 0.17 % | 93 to 94 MB | 0.06 % |
| Loopback alone, 30 s | 0.10 / 0.18 % | 144 to 140 MB | 0.01 / 0.15 % | 91 to 90 MB | 0.06 % |
| Both, 30 s | 0.08 / 0.31 % | 144 to 138 MB | 0.01 / 0.16 % | 90 to 90 MB | 0.08 % |
| **Both, 10 min** | **0.12 / 0.38 %** | **144 to 164 MB** | **0.00 / 0.27 %** | **89 to 89 MB** (max 92) | 0.08 % |

The main process grew by 20 MB over the 10 minutes. Most of that is the probe itself (it keeps every latency value,
about 60 000 numbers, and one metrics row per second); the capture window, which does the real work, stayed flat. The
growth should be re-checked in issue 14 or later without the probe.

## Checks that the data is real
- Format: every frame that reached the service passed `parseFrame` (exactly 640 bytes); other sizes are dropped and
  counted in unit tests.
- Loopback carries what the PC plays: with the test tone at amplitude 3000 the 440 Hz level in the system frames rose
  from about 720 (nothing added) to about 2460. The PC was playing other audio the whole time (peak near full scale), so
  silence on the loopback was never measured.
- Microphone: peak 117 to 1347 and RMS 8 to 21 in a quiet room, so it carries a real, low signal. With Chromium's fake
  device (e2e) the beep arrives at full scale.
- Timestamps: the largest step between two consecutive frames was 21 to 24 ms in the short runs and 57 to 59 ms once in
  the long run (a short stall of the page; the sequence numbers showed no gap).

## Findings that change how later issues should use this
1. **Starting loopback while the microphone is running delays the microphone frames once, by up to about 1 s** (910 ms
   and 1000 ms in the two runs that did it). Calling `getDisplayMedia` and creating its AudioContext keeps the capture
   page busy. No frame was lost: the queue absorbs it (5 s). Consumers must tolerate one burst of late frames at the
   start of the second source; do not treat it as an error.
2. `getDisplayMedia` worked from the hidden window without a user gesture or a visible picker. The video track is
   stopped at once and never read.
3. Windows showed no microphone prompt for the app on this PC (the "desktop apps" privacy switch was on). If a user
   has that switch off, `getUserMedia` fails and the service reports `audio_permission_denied`.
4. **`--use-fake-ui-for-media-stream` answers the permission prompt by itself and skips Electron's permission
   handlers.** With it, the main window also got the microphone and screen capture. The e2e tests therefore use only
   `--use-fake-device-for-media-stream`, and the test that checks the main window gets nothing depends on that.
5. Echo cancellation, noise suppression and automatic gain are off for the microphone, so the signal is as raw as
   Chromium offers. If the user plays the meeting through speakers, the microphone will also contain the other
   people. That is for the transcription issue to handle (for example by labelling or by headphones advice).
6. The microphone list needs no permission, but labels can be empty until one capture has been allowed; the service
   then returns "Microphone 1", "Microphone 2" and so on.

## Not covered (reasons to look at a native helper later, none needed now)
- Capturing one application's audio only: loopback is the whole system mix.
- Excluding Sideglass's own sound from the loopback (it makes none today).
- Windows 10 and other Windows 11 builds, Bluetooth headsets that switch profile when the microphone opens, devices
  with a sample rate below 16 kHz (the framer refuses them), and a device changing sample rate mid-capture.
- Silence on the loopback (whether frames keep flowing when nothing plays) and a PC with no output device. The e2e test
  for loopback skips itself if the start fails, so a machine without one does not fail the suite.
- Sleep and resume, and more than 10 minutes.

## Reproduce
```
npm run package
node scripts/measure-audio.mjs 600 microphone,system --tone --out result.json
```
Arguments: seconds, comma-separated sources (empty for an idle baseline), `--tone` to play the test tone, `--out` for the
JSON. Set `TONE_AMP` (default 600 of 32767) to change the tone's level. The numbers above come from the runs of
2026-12-22 on this PC.
