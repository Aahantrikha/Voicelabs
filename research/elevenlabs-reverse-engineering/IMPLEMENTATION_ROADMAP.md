# Implementation Roadmap & Existing Repository Audit

**Research Date:** 2026-11-26  
**Project Directory:** `C:\Users\AahanTrikha\Desktop\elevenlabs-platform`

---

## 1. Existing Repository Audit (Section 7 Compliance)

- **Audit Result**: Prior to initialization, `C:\Users\AahanTrikha\Desktop\elevenlabs-platform` did not exist (`C:\Users\AahanTrikha` was a Windows user home directory containing no application codebase).
- **Initialization**: We initialized a clean Git repository at `C:\Users\AahanTrikha\Desktop\elevenlabs-platform` with `research/elevenlabs-reverse-engineering/`.
- **Architecture Decision**: Because the project starts from an empty repository, we adopt the approved full-stack TypeScript architecture:
  - **Framework**: Next.js (App Router, TypeScript, Tailwind CSS) paired with a lightweight custom Node HTTP + WebSocket server (`server.ts` using `ws`) so both SSR/API Routes and bidirectional real-time audio WebSockets run seamlessly on a single local port (`http://localhost:3000`).
  - **Database**: SQLite via **Prisma ORM** (`prisma/schema.prisma`) for zero-external-dependency local persistence with clean relational modeling.
  - **Validation & Testing**: **Zod** for request/schema validation; **Vitest** for unit/service/API integration tests.
  - **Provider Abstraction**: Pluggable interfaces (`TTSProvider`, `STTProvider`, `LLMProvider`, `AudioLabProvider`) supporting real ElevenLabs (`@elevenlabs/elevenlabs-js` / REST), OpenAI, Anthropic, and Gemini APIs when credentials are provided in `.env`, plus an explicitly labeled **Demo Mode** when keys are absent.

---

## 2. Phased Delivery Plan

### Phase 1 — Foundation
- Initialize Next.js + TypeScript + Tailwind + custom WebSocket `server.ts` + Prisma/SQLite schema.
- Seed default workspace, demo user, curated multilingual voices (including Indian accents/languages), sample agent, sample KB doc, and sample tools.
- Implement Auth (`/api/auth/*`), Workspace settings (Residency, Zero Retention), API Keys (`/api/api-keys`), rate limiter, and Dashboard navigation shell.

### Phase 2 — Speech Studio
- TTS generation API (`/api/tts`) with ElevenLabs REST + OpenAI + Demo WAV synthesizer.
- Voice Library browser (`/api/voices`) with search/category/language/accent filters.
- Model selector (`eleven_v3`, `eleven_multilingual_v2`, `eleven_flash_v2_5`, `eleven_turbo_v2_5`), voice settings (`stability`, `similarity_boost`, `style`, `speed`, `use_speaker_boost`), output format selector, waveform audio player with alignment scrubber, download, and persisted history.

### Phase 3 — Voice Agents (Core Real-Time Platform)
- Agent CRUD & Studio (`/agents`, `/agents/[id]`) configuring system prompt, `firstMessage`, LLM, TTS voice/model, ASR settings, turn timeout, and dynamic variables.
- Real-time bidirectional WebSocket orchestrator (`/ws/agent`) + WebRTC peer-connection signaling (`/api/agents/[id]/session-token`).
- Browser `AudioWorklet` mic capture (PCM16 16kHz) + `AudioWorklet` playback queue with animated Three.js/Canvas reactive Orb, live waveform, live transcript, barge-in interruption handling, and session termination.
- Text chat mode & simulation runner for testing without a microphone.

### Phase 4 — Agent Tools, Knowledge Base & Guardrails
- Tool registry supporting **Webhook Tools** (real server-side HTTP execution), **Client Tools** (`client_tool_call` -> browser handler -> `client_tool_result`), and **System Tools** (`end_call`, `transfer_to_number`, `update_state`).
- Knowledge Base ingestion (text/file upload/URL) with chunking + BM25/TF-IDF relevance retrieval & full-context injection.
- Guardrails engine (Focus, Prompt Injection detection, Custom blocking policy rules with `end_call` / refuse actions).
- Conversation logs & turn-by-turn inspection (transcripts, tool calls, latency, guardrail events, evaluation runs).

### Phase 5 — Enterprise & Telephony
- Telephony registry supporting **Twilio**, **SIP Trunk**, **Exotel** (Voicebot WS / Connect API), **Ozonetel** (SIP), and **Plivo** (Zentrunk India KYC/SIP URIs) with India residency validation (`in-residency`).
- Outbound call trigger & interactive call flow/transfer simulator + inbound webhook receiver with HMAC signature verification.
- Usage Analytics dashboard (characters, agent minutes, STT seconds, LLM tokens, Demo vs Live split), API Key management, and Organization/Workspace residency & privacy settings.

### Phase 6 — Additional Audio Modules
- **Speech-to-Text (Scribe Studio)**: File upload transcription + live streaming mic transcription over `/ws/stt`, word timestamps, and speaker diarization.
- **Voice Cloning & Voice Design**: Sample audio upload with strict validation & mandatory explicit consent attestation + audit record.
- **Creative Audio Lab**: Sound Effects generator, Voice Changer (Speech-to-Speech), Voice Isolator, and Dubbing pipeline with real ElevenLabs API support + clearly labeled Demo DSP/synthesis fallbacks.

---

## 3. Environment Variables Reference (`.env.example`)
- `DATABASE_URL="file:./dev.db"`
- `SESSION_SECRET` — HMAC secret for session & ephemeral WS tokens
- `ELEVENLABS_API_KEY` — Optional; enables live ElevenLabs TTS, Scribe STT, IVC, STS, Dubbing, SFX, Isolator
- `ELEVENLABS_RESIDENCY` — `global` | `us` | `eu-residency` | `in-residency` | `sg-residency`
- `OPENAI_API_KEY` — Optional; enables OpenAI GPT LLM, Whisper STT, and OpenAI TTS
- `ANTHROPIC_API_KEY` — Optional; enables Claude models in Agent Orchestrator
- `GEMINI_API_KEY` — Optional; enables Gemini models in Agent Orchestrator
- `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` — Optional; live Twilio outbound calls
- `WEBHOOK_SIGNING_SECRET` — HMAC secret for webhook verification
