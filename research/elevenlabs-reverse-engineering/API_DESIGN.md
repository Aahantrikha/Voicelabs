# API & Real-Time Protocol Design

**Research Date:** 2026-11-26  
**Goal:** Align our REST & WebSocket API surface with ElevenLabs' publicly documented API patterns (`elevenlabs.io/docs`, `agent.asyncapi.yaml`, `scribe.asyncapi.yaml`, `elevenlabs-js`, `elevenlabs-python`) while remaining clean, extensible, and local-first.

---

## 1. Authentication & Security Conventions

- **Session Auth (Web Dashboard)**: HTTP-only signed session cookie (`el_session`) backed by `Session` table, with automatic default workspace bootstrap on first run for frictionless local evaluation plus real sign-in/register flows.
- **Programmatic API Keys**: `x-api-key` or `Authorization: Bearer sk_el_...` validated against SHA-256 `ApiKey.keyHash`.
- **Single-Use / Ephemeral Session Tokens**:
  - `POST /api/agents/[id]/session-token` -> returns short-lived signed HMAC token (`wsUrl` + `webrtcToken` metadata) so browser clients never hold raw provider API keys (mirroring `elevenlabs.tokens.singleUse.create` and `getWebrtcToken`).
- **Webhook Signing**: Outbound/inbound webhook verification helper using `t=<unix>,v0=<hmac_sha256>` with 30-minute replay window (mirroring `elevenlabs-js/src/wrapper/webhooks.ts`).
- **Rate Limiting & Validation**: All endpoints validate payloads with **Zod** and enforce per-IP/workspace sliding-window rate limits.

---

## 2. REST API Endpoints

### A. Workspace, Auth & Keys (Phase 1 & 5)
- `GET /api/health` — System health, provider availability (`elevenlabs`, `openai`, `anthropic`, `gemini`, `demo`), residency config.
- `POST /api/auth/login` | `POST /api/auth/register` | `POST /api/auth/logout` | `GET /api/auth/me`
- `GET /api/workspaces` | `POST /api/workspaces` | `PATCH /api/workspaces/[id]` (residency, zeroRetentionMode, quotas)
- `GET /api/api-keys` | `POST /api/api-keys` | `DELETE /api/api-keys/[id]`
- `GET /api/analytics/usage` — Aggregated TTS chars, agent minutes, STT seconds, LLM tokens, breakdown by provider & demo vs. live.

### B. Speech Studio & Voices (Phase 2 & 6)
- `GET /api/models` — Available TTS/STT/Audio models with latency, supported languages, and active provider status.
- `GET /api/voices` — List workspace + library voices with query filters (`search`, `category`, `language`, `accent`, `gender`, `useCase`).
- `POST /api/voices/clone` — Multipart sample upload + mandatory `consentConfirmed: true` + `consentStatement` -> creates Instant Voice Clone (ElevenLabs IVC if key configured, or validated local profile in Demo Mode).
- `POST /api/voices/design` — Prompt-based voice preview design (`voiceDescription`, `sampleText`).
- `DELETE /api/voices/[id]`
- `POST /api/tts` — Synthesizes speech (`text`, `voiceId`, `modelId`, `outputFormat`, `voiceSettings: { stability, similarity_boost, style, speed, use_speaker_boost }`, `stream?: boolean`). Returns audio stream or JSON metadata + `/api/audio/[id]` URL + character alignment timestamps + `X-Provider-Mode` header.
- `GET /api/tts/history` | `DELETE /api/tts/history/[id]`
- `GET /api/audio/[id]` — Serves persisted generated audio files safely with `Content-Type` and `Accept-Ranges` support.

### C. Conversational AI / Voice Agents (Phase 3 & 4)
- `GET /api/agents` | `POST /api/agents`
- `GET /api/agents/[id]` | `PATCH /api/agents/[id]` | `DELETE /api/agents/[id]`
- `POST /api/agents/[id]/session-token` — Mints ephemeral WS / WebRTC session credentials.
- `POST /api/agents/[id]/simulate` — Runs multi-turn text simulation + evaluation criteria scoring (`SimulateConversation`).
- `GET /api/conversations` | `GET /api/conversations/[id]` (full turns, tool calls, guardrail events, analytics)
- `GET /api/tools` | `POST /api/tools` | `DELETE /api/tools/[id]`
- `GET /api/knowledge-base` | `POST /api/knowledge-base` (text/file/URL ingestion + chunking) | `DELETE /api/knowledge-base/[id]`

### D. Telephony & Enterprise (Phase 5)
- `GET /api/telephony/numbers` | `POST /api/telephony/numbers` | `PATCH /api/telephony/numbers/[id]` | `DELETE /api/telephony/numbers/[id]`
- `POST /api/telephony/outbound` — Initiates/simulates outbound call via configured Twilio / SIP / Exotel / Ozonetel / Plivo profile.
- `POST /api/telephony/webhook/[provider]` — Handles inbound/status/Exotel Voicebot or Twilio/Plivo call events with signature validation.
- `GET /api/telephony/calls` — Call logs, duration, transfer status.

### E. Additional Audio Lab Modules (Phase 6)
- `POST /api/stt` — Multipart audio file transcription (`languageCode`, `diarize`, `tagAudioEvents`, `timestamps`).
- `GET /api/stt/history`
- `POST /api/audio-lab/sound-effects` — Text prompt + `durationSeconds` (0.5–10s) + `loop`.
- `POST /api/audio-lab/voice-changer` — Multipart audio + target `voiceId` -> transformed audio.
- `POST /api/audio-lab/voice-isolator` — Multipart audio -> noise-reduced audio.
- `POST /api/audio-lab/dubbing` — Multipart audio + `sourceLang` + `targetLang` -> transcribed, translated, and re-synthesized dubbed audio.

---

## 3. Real-Time WebSocket & WebRTC Contracts

### 3.1 Agent Realtime WebSocket (`ws://.../ws/agent?agentId=...&token=...`)
Follows ElevenLabs `agent.asyncapi.yaml` message envelopes:
- **Client → Server**:
  - `conversation_initiation_client_data` (`dynamic_variables`, `conversation_config_override`, `user_id`)
  - `{ "user_audio_chunk": "<base64 PCM16 16kHz>" }`
  - `{ "type": "user_audio_commit" }` (optional end-of-utterance hint from client VAD)
  - `{ "type": "user_message", "text": "..." }`
  - `{ "type": "contextual_update", "text": "...", "context_id": "..." }`
  - `{ "type": "client_tool_result", "tool_call_id": "...", "result": "...", "is_error": false }`
  - `{ "type": "interrupt" }` (client barge-in trigger)
  - `{ "type": "pong", "event_id": 123 }`
- **Server → Client**:
  - `conversation_initiation_metadata` (`conversation_id`, `agent_output_audio_format`, `user_input_audio_format`, `provider_mode`)
  - `vad_score` (`vad_score`)
  - `tentative_user_transcript` / `user_transcript` (`user_transcript`, `event_id`)
  - `agent_chat_response_part` (`type: "start" | "delta" | "stop"`, `text`, `event_id`)
  - `agent_response` (`agent_response`, `event_id`)
  - `audio` (`audio_event: { audio_base_64, event_id, alignment }`)
  - `interruption` (`interruption_event: { event_id }`)
  - `agent_response_correction` (`original_agent_response`, `corrected_agent_response`, `event_id`)
  - `client_tool_call` / `agent_tool_request` / `agent_tool_response`
  - `guardrail_triggered` (`rule_name`, `stage`, `action`, `reason`)
  - `ping` (`event_id`, `ping_ms`)
  - `error` (`message`, `code`)

### 3.2 Realtime STT WebSocket (`ws://.../ws/stt?token=...`)
Follows `scribe.asyncapi.yaml`:
- **Client → Server**: `input_audio_chunk` (`audio_base_64`, `commit`, `sample_rate`)
- **Server → Client**: `session_started`, `partial_transcript`, `committed_transcript_with_timestamps`, `diarized_transcript`, `error`.
