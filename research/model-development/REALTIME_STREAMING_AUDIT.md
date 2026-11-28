# VoxForge Real-Time Streaming Audit

**Audit Date:** 2026-11-26  
**Code Inspected:** [`src/server/wsGateway.ts`](../../src/server/wsGateway.ts), [`src/lib/providers/llm.ts`](../../src/lib/providers/llm.ts), [`src/lib/providers/tts.ts`](../../src/lib/providers/tts.ts), [`services/voxforge_stt/app.py`](../../services/voxforge_stt/app.py), [`services/voxforge_tts/app.py`](../../services/voxforge_tts/app.py), [`services/voxforge_llm/app.py`](../../services/voxforge_llm/app.py)

---

## 1. Stage-by-Stage Streaming Truth Table

| Subsystem | Actual Transport Behavior | Buffered vs. True Incremental? | Notes |
|---|---|---|---|
| **Browser Audio Capture** | `AudioWorklet` (`pcm-capture-processor.js`) sends `16kHz` PCM16 chunks continuously over WebSocket | **True Streaming** | Low overhead (`20–40 ms` frames). |
| **STT (`voxforge-stt` `/ws/stt`)** | Accumulates PCM chunks; runs incremental `partial_transcript` every `40,000` bytes (`~1.25s`, `beam_size=1`) and `committed_transcript_with_timestamps` on VAD/commit (`beam_size=2`) | **Incremental Partials + Commit Batch** | `faster-whisper` is encoder-decoder Whisper (not causal frame-by-frame transducer); VAD end-of-turn reduced from `950 ms` → `650 ms`. |
| **LLM (`voxforge-llm` → `llama-server`)** | HTTP SSE (`stream=true`) yields token chunks token-by-token (`delta.content` / `delta.tool_calls`), stripping `<think>` tags on the fly | **True Token Streaming** | Multi-hop tool call hop 1 completes before hop 2 streams final spoken tokens. |
| **LLM → TTS Pipeline (`wsGateway.ts`)** | **Upgraded:** `onTokenDelta` feeds an ordered FIFO `ttsQueue` on every sentence (`[.!?;]\s+`) or clause (`[,:—]\s+` with `>= 5` words / `>= 32` chars) | **True Incremental Segment Streaming** | Observed `tts_queue_start_ms` firing **244–325 ms** after `llm_first_token_ms`, overlapping TTS synthesis with ongoing LLM decoding. |
| **TTS (`voxforge-tts` `/v1/tts/stream`)** | Splits text into segments, synthesizes segment `i` via Kokoro ONNX, yields `8000`-byte (`250 ms` @ `16kHz` PCM16) frames immediately | **Sentence/Clause Streaming** | Intra-segment synthesis is whole-sentence ONNX (`~1.4–2.5s` on CPU), then streamed immediately as `250ms` PCM16 frames. |
| **Browser Playback & Barge-In** | `AudioWorklet` (`pcm-playback-processor.js`) + `AbortController` | **True Streaming + Immediate Flush** | `triggerInterruption()` aborts both LLM + TTS `fetch` streams, clears `ttsQueue`, and emits `{ type: "interruption" }` to flush playback (`4` verified interruptions across 20 turns). |

---

## 2. Ordering, Synchronization & Cancellation Verification

1. **FIFO Audio Ordering:** `drainTtsQueue()` awaits `streamSpeechPcm16` sequentially per queued segment (`while (!abort.signal.aborted)`), preventing out-of-order segment interleaving even when short segments synthesize quickly.
2. **2-Byte PCM16 Framing:** `streamSpeechPcm16` in `src/lib/providers/tts.ts` preserves odd carryover bytes across HTTP chunks so `Int16Array` decoding in `pcm-playback-processor.js` never shifts channels/endianness.
3. **Aborted Mid-Think Safety:** `abort.signal` listener wakes any idle `ttsWakeResolve` waiter immediately when interrupted before the first TTS segment arrives, preventing dangling promises.
