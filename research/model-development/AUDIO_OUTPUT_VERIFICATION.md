# VoxForge Browser Audio Output Verification

**Date:** 2026-11-27  
**Inspected Pipeline:** `Qwen3-1.7B` → `voxforge-tts` (`Kokoro-82M` `24kHz` → `16kHz` PCM16) → WS `audio` (`base64`) → [`src/lib/audio/browserAgentSession.ts`](../../src/lib/audio/browserAgentSession.ts) → [`public/worklets/pcm-playback-processor.js`](../../public/worklets/pcm-playback-processor.js) → `GainNode` → `AnalyserNode` → `AudioContext.destination`

---

## 1. Root Causes Fixed

1. **False Barge-In Aborting TTS Before Audio Arrived:** Single-frame `rms > 0.025` mic events triggered `user_barge_in` while Kokoro was synthesizing greeting chunk 1, causing `RX: 0 chunks`. Fixed by requiring `>= 2` consecutive frames with `rms > 0.065`.
2. **Suspended `AudioContext` Guard:** Added automatic `this.audioCtx.resume()` whenever `audio` frames arrive while `audioCtx.state === "suspended"`.
3. **Output Device Selector & Independent Speaker Test:** Added `audiooutput` selector (`setSinkId` when supported) and `runSpeakerHardwareTest()` playing a 3-tone chime (`440Hz / 554Hz / 659Hz`) through `AnalyserNode` so the **Agent Output** meter and physical speakers can be tested prior to starting a call.
4. **Live RX Audio Telemetry:** Displays `AudioCtx` state, sample rate, chunk count, and total kilobytes received (`RX: N chunks (M KB)`).

---

## 2. Automated vs. Manual Physical Speaker Verification

- **Automated Edge Browser Verification:**
  - `Test Speaker` succeeded: `Speaker chime played (48000Hz). Confirm you heard 3 tones.`
  - Live `/ws/agent` session verified `AudioCtx: running (48000Hz)` receiving **`7 chunks (47KB)`** on greeting and **`33 chunks (231KB)`** across 5 live turns + Interrupt + End Call with FIFO playback ordering and even 2-byte PCM16 frames.
- **Manual Physical Speaker Check Required by User:**
  - Confirm audible playback through your laptop speakers/headphones:
    1. Click **Test Speaker** and confirm you hear 3 ascending tones while the cyan **Agent Output** meter moves.
    2. Click **Start Live Conversation** and confirm you hear the full spoken greeting without the start or end cutting off.
    3. While the agent speaks a multi-sentence answer, click **Interrupt (Barge-In)** (or speak firmly) and confirm audio stops immediately.
