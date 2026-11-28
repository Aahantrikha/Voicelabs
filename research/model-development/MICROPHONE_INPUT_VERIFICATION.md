# VoxForge Browser Microphone Input Verification

**Date:** 2026-11-27  
**Inspected Pipeline:** Physical/Browser Mic (`getUserMedia`) → `AudioContext` (`48000 Hz`) → [`public/worklets/pcm-capture-processor.js`](../../public/worklets/pcm-capture-processor.js) (`16000 Hz` `Int16Array`, `3200`-sample / `200 ms` chunks) → Base64 WS `user_audio_chunk` → [`src/server/wsGateway.ts`](../../src/server/wsGateway.ts) → `voxforge-stt`

---

## 1. Fixes & Capabilities Added

- **Microphone Device Selector (`enumerateDevices`):** Added `audioinput` dropdown in [`src/app/agents/[id]/page.tsx`](../../src/app/agents/[id]/page.tsx) passed to `getUserMedia({ audio: { deviceId: { exact } } })`.
- **Independent Mic Hardware Test (`runMicrophoneHardwareTest`):** Opens selected mic for `3.5s`, drives the live **Mic Input** waveform & percentage meter (`RMS * 6`), reports sample rate (`48000Hz -> 16kHz PCM16`), and stops all tracks cleanly on completion.
- **Auto-Commit VAD Repair:** Fixed early `return` in `wsGateway.ts` so `sttWsReady === true` automatically triggers `commit: true` after `650 ms` of post-speech silence.
- **Clean Hardware Release:** `BrowserAgentSession.stop()` stops every `MediaStreamTrack`, disconnects `AudioWorkletNode`, resets `inputVol = 0`, and closes `AudioContext`.

---

## 2. Automated vs. Manual Physical Hardware Verification

- **Automated Edge Browser Verification (Virtual Audio Device):**
  - `navigator.mediaDevices.getUserMedia` granted permission cleanly.
  - `Test Mic` reported: `Mic OK (Fake Default Audio Input, 48000Hz -> 16kHz PCM16, peak=100%).`
  - Live `user_audio_chunk` frames streamed over `/ws/agent` and `vad_score` telemetry returned cleanly.
- **Manual Physical Microphone Check Required by User:**
  - Headless browser automation cannot speak acoustically into the physical laptop microphone. Please run the 4-step manual check below:
    1. Start services (`npm run services:start`) and web server (`npm run dev`), open `http://localhost:3000/agents`, and open your agent.
    2. Select your physical microphone in the **Mic Input** selector and click **Test Mic** — speak normally for 3 seconds and confirm the green waveform moves and `peak > 5%`.
    3. Click **Start Live Conversation**, wait for the greeting to finish, speak a sentence naturally, and pause ~1 second — confirm your spoken words appear in the transcript.
    4. Click **End Call** and verify the browser tab microphone indicator disappears immediately.
