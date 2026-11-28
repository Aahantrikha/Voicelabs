# VoxForge Browser WebSocket Debugging & Root-Cause Report

**Date:** 2026-11-27  
**Browser Verified:** Microsoft Edge (Playwright Chromium) against `tsx server.ts` (`http://127.0.0.1:3156/agents`)  

---

## 1. Root Causes Identified

1. **Opaque Error Masking (`src/lib/audio/browserAgentSession.ts`):**
   - Previously, `ws.onerror` immediately rejected `openWebSocket()` with the generic string `"WebSocket connection error"`, hiding the actual `CloseEvent.code` (`1006` when `next dev` runs instead of `server.ts`, or `1008` on invalid/expired token) and endpoint URL.
   - **Fix:** Deferred initial handshake rejection until `ws.onclose` receives the actual close code/reason, surfacing actionable diagnostics (e.g., `WebSocket handshake failed (Code 1006). Ensure server.ts is running via 'npm run dev', not plain 'next dev'.`).
2. **Dead-Code Auto-Commit in Live Streaming STT (`src/server/wsGateway.ts`):**
   - When `sttWsReady === true` (`voxforge-stt` `/ws/stt` connected), `wsGateway.ts` returned early immediately after forwarding `input_audio_chunk` (`commit: false`), bypassing the `650 ms` VAD silence detector below it so automatic end-of-turn commits never fired during physical microphone speech.
   - **Fix:** Moved `speechActive` / `lastSpeechAt > 650 ms` auto-commit logic inside the `sttWsReady` path so spoken turns automatically commit to `voxforge-stt` when the user pauses.
3. **Hyper-Sensitive Single-Frame Barge-In Killing Greeting Audio (`src/server/wsGateway.ts`):**
   - Edge Playwright inspection captured `RECV: {"type":"agent_response", ...}` followed immediately by `RECV: {"type":"interruption", "reason":"user_barge_in"}` before chunk 1 of Kokoro TTS arrived, resulting in `RX: 0 chunks (0KB)`.
   - A single `200 ms` mic frame (`rms > 0.025`, triggered by mic startup click/echo/fake stream beep) aborted `streamAgentReplyAudio` while `isAgentSpeaking === true`.
   - **Fix:** Added sustained barge-in gating (`bargeInFrames >= 2` consecutive frames with `rms > 0.065`, ~`400 ms` sustained speech).

---

## 2. Live Browser Verification Results (Microsoft Edge)

- **Handshakes & Console:** `/agents` → `/agents/[id]` → `POST /api/agents/[id]/session-token` (`200`) → `ws://127.0.0.1:3156/ws/agent?...&mode=live` (`WebSocket: connected`, `PAGE_ERRORS: []`).
- **Audio Chunk Delivery:** Greeting audio received cleanly (`AudioCtx: running (48000Hz) · RX: 7 chunks (47KB)`), growing to **`RX: 33 chunks (231KB)`** across 5 consecutive turns + Interrupt + End Call (`WebSocket: disconnected`).
