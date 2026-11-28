# Real-Time Audio Pipeline Analysis

**Research Date:** 2026-11-26  
**Verified Sources:**
- `packages/client/src/platform/web/input.ts` & `output.ts`
- `packages/client/worklets/rawAudioProcessor.js` & `audioConcatProcessor.js`
- `packages/client/src/utils/WebRTCConnection.ts` & `WebSocketConnection.ts`
- `packages/client/src/VoiceConversation.ts`
- `elevenlabs-python/src/elevenlabs/conversational_ai/default_audio_interface.py`

---

## 1. Transport Comparison: WebRTC (LiveKit) vs. WebSocket

| Aspect | WebRTC (`WebRTCConnection.ts`) | WebSocket (`WebSocketConnection.ts`) |
|---|---|---|
| **Underlying Stack** | `livekit-client` (`Room`, `LocalAudioTrack`, `RemoteAudioTrack`) | Native `WebSocket` with subprotocol `["convai", "bearer.<token>"]` |
| **Server URLs** | `wss://livekit.rtc.elevenlabs.io` (and `eu`/`in` residency variants) | `wss://api.elevenlabs.io/v1/convai/conversation?agent_id=...` |
| **Auth Mechanism** | Server mints `conversationToken` via `getWebrtcToken({ agentId })` | Public `agent_id`, `signedUrl`, or `bearer` subprotocol |
| **Media Transport** | UDP/ICE RTP Opus frames (built-in AEC, NS, AGC, jitter buffer) | JSON frames with base64 `user_audio_chunk` / `audio_base_64` |
| **Control Events** | LiveKit DataChannel (`sendMessage` JSON) | Same WebSocket text frames |
| **When Selected (`ConnectionFactory.ts`)** | Default for browser voice sessions & when `conversationToken` is provided | `textOnly`, `signedUrl`, self-hosted `orchestrator`, or Node/Python CLI clients |

---

## 2. Browser Audio Capture Pipeline (Verified in `input.ts` & `rawAudioProcessor.js`)

1. **Constraints (`MediaDeviceInput.create`)**:
   - `echoCancellation: true`, `noiseSuppression: true`, `autoGainControl: true`, `channelCount: { ideal: 1 }`, `voiceIsolation: true`, `sampleRate: { ideal: 16000 }`.
   - iOS headphone preference heuristic (`airpod`, `headphone`, `earphone`) if enabled.
2. **Sample Rate & Resampling**:
   - Checks `navigator.mediaDevices.getSupportedConstraints().sampleRate`.
   - If the browser AudioContext cannot run at target `16000` Hz (e.g., 48kHz hardware rate), loads `libsamplerate` WASM inside the AudioWorklet (`addLibsamplerateModule`) and resamples `sampleRate -> outputSampleRate` inside `process()`.
3. **Chunking & Encoding (`rawAudioProcessor.js`)**:
   - Accumulates samples to `chunkDurationMs` (250ms default = 4,000 samples @ 16kHz in `InputController`, or 25ms default in worklet).
   - Computes RMS volume (`Math.sqrt(sum / len)`) for UI visualizers without touching main thread.
   - Encodes Float32 `[-1, 1]` to `Int16Array` (PCM16) or `Uint8Array` (ITU-T G.711 μ-law via `encodeSample` lookup table).
   - If muted, emits zeroed buffer instead of stopping stream to keep clock/pipeline alive.

---

## 3. Browser Audio Playback & Interruption Pipeline (Verified in `output.ts` & `audioConcatProcessor.js`)

1. **Audio Graph**:
   `AudioConcatProcessor (AudioWorkletNode)` -> `GainNode` -> `AnalyserNode` -> `MediaStreamAudioDestinationNode` -> hidden `<audio autoplay>` element (enables `audioElement.setSinkId(outputDeviceId)` device switching).
2. **iOS Safari Priming**:
   - `maybePrimeIosPlayback` pushes 100ms of silence (`0xFF` for μ-law because `0x00` decodes to `-32124` and causes a loud pop; `0x0000` for PCM16) and calls `audioElement.play()`.
3. **Seamless Playback & Alignment Tracking**:
   - Worklet maintains a FIFO queue of `{ samples, chunkId }`. When a new chunk begins playing, it posts `{ type: "chunk_start", chunkId }` back to main thread to synchronize character alignment (`OutputChunkMetadata`).
   - When the queue empties, it posts `{ type: "process", finished: true }` so `VoiceConversation` switches UI state from `"speaking"` to `"listening"`.
4. **Barge-In / Interruption Sequence (`VoiceConversation.ts` & `output.ts`)**:
   - Server detects user speech during agent turn and sends `{ type: "interruption", interruption_event: { event_id } }`.
   - `BaseConversation` records `lastInterruptTimestamp = event_id`. Any late-arriving `audio` frames with `event_id <= lastInterruptTimestamp` are discarded.
   - `MediaDeviceOutput.interrupt(resetDuration = 2000)`:
     1. Posts `{ type: "interrupt" }` to worklet.
     2. Smoothly ramps `gain.gain.exponentialRampToValueAtTime(0.0001, currentTime + resetDuration / 1000)` to prevent an audible click.
     3. Schedules `clearInterrupted` after fade (or immediately upon the next `playAudio()` call, which cancels scheduled gain ramps and resets `gain.gain.value = this.volume` before queuing the new turn's audio).

---

## 4. Target Implementation Strategy for `elevenlabs-platform`

In our Next.js + WebSocket platform:
- **Browser Mic Capture**: Implement a dedicated `AudioWorklet` processor (`public/worklets/pcm-capture-processor.js`) capturing 16kHz PCM16 (with built-in linear/sinc downsampling from `AudioContext.sampleRate` to 16kHz so no external WASM CDN is required), plus RMS energy calculation for client-side VAD & Orb reactivity.
- **Browser Audio Playback**: Implement a ring-buffer / chunk-queue `AudioWorklet` (`public/worklets/pcm-playback-processor.js`) connected to `GainNode -> AnalyserNode -> AudioContext.destination` with instant `interrupt()` fade-out + buffer flush and `eventId` gating.
- **Transport**: Full-duplex WebSocket (`/ws/agent`) carrying binary/base64 PCM16 audio + JSON control events (`AgentAsyncAPI` compatible), plus a WebRTC peer-connection mode (`/api/agents/[id]/webrtc-token` + `/api/webrtc/offer`) using standard browser `RTCPeerConnection` / `RTCDataChannel` so both WebSocket and WebRTC workflows are genuinely testable locally.
