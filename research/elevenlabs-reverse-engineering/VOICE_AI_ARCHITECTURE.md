# Voice AI System Architecture

**Research Date:** 2026-11-26  
**Scope:** Both (A) Verified & Inferred ElevenLabs Architecture and (B) Target Architecture for our `elevenlabs-platform` implementation.

---

## 1. Reference Architecture (ElevenLabs Ecosystem — Verified vs. Inferred)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│                          CLIENT LAYER (Browser / Mobile / Telephony)          │
│  Web UI (Next.js / React / ElevenLabs UI Orb, Waveform, TranscriptViewer)     │
│  Audio Pipeline: Web Audio Worklets (16kHz PCM16 / μ-law) OR LiveKit WebRTC   │
│  Telephony Edge: Twilio Media Streams | Exotel Voicebot WS | Plivo/Ozonetel SIP│
└─────────────────────────┬───────────────────────────────┬─────────────────────┘
                          │ HTTPS / REST                  │ WSS / WebRTC (LiveKit)
                          ▼                               ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│                   REGIONAL API GATEWAY & RESIDENCY ROUTING                    │
│  Global/US: api.elevenlabs.io | EU: api.eu.residency.elevenlabs.io            │
│  India: api.in.residency.elevenlabs.io | SG: api.sg.residency.elevenlabs.io   │
│  Auth: xi-api-key | Signed WS URL | Single-Use Token | WebRTC ConversationToken│
└──────────┬───────────────────────┬──────────────────────────┬─────────────────┘
           │                       │                          │
           ▼                       ▼                          ▼
┌────────────────────┐  ┌──────────────────────┐  ┌─────────────────────────────┐
│  AUDIO STUDIO APIs │  │  CONVERSATIONAL AI   │  │   TELEPHONY & SIP GATEWAY   │
│  - TTS (REST + WS) │  │  ORCHESTRATOR        │  │   - Inbound/Outbound Router │
│  - Scribe STT      │  │  - VAD & Turn Pred.  │  │   - SIP Trunk / REFER       │
│  - IVC / PVC /     │  │  - Workflow Engine   │  │   - Exotel / Ozonetel /     │
│    Voice Design    │  │  - KB / RAG Query    │  │     Plivo / Twilio Bridges  │
│  - STS / Isolator  │  │  - Guardrails 2.0    │  └─────────────────────────────┘
│  - Dubbing / SFX / │  │  - Tool Executor     │
│    Music           │  │    (Server/Client/MCP)│
└──────────┬─────────┘  └──────────┬───────────┘
           │                       │
           ▼                       ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│                 INFERENCE & DATA LAYER (Proprietary / Inferred)               │
│  Acoustic & Vocoder Models (v3/Flash/Turbo/Multilingual/v4) | Scribe ASR      │
│  External/Hosted LLMs (Gemini, Claude, GPT, Custom LLM)                       │
│  Vector Store (KB RAG) | Object Storage (Audio/Voices) | Metering & Audit DB  │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Verified**: Regional endpoints (`environment.py`, `location.ts`), WebSocket vs LiveKit WebRTC split (`ConnectionFactory.ts`), single-use tokens (`scribe-token/route.ts`), `getWebrtcToken`, HMAC webhooks (`webhooks.ts`), Guardrails schema, `agent.asyncapi.yaml`, `scribe.asyncapi.yaml`.
- **Inferred**: Internal microservice separation between API gateway, orchestrator, vector RAG service, and GPU model workers.

---

## 2. Target Platform Architecture (Our `elevenlabs-platform` Implementation)

Based on the approved stack (**Next.js App Router + TypeScript + Custom WebSocket/HTTP Server + Prisma/SQLite + Provider Abstraction + Explicit Demo Mode**), our original platform uses a clean modular architecture:

### 2.1 Layer Separation
1. **Frontend (`src/app/`, `src/components/`)**:
   - **App Shell**: Persistent left navigation (Dashboard, Speech Studio, Voice Library & Cloning, Agents Studio, Knowledge Base, Tools, Telephony, Audio Lab [STT/SFX/Voice Changer/Isolator/Dubbing], Analytics, Settings & API Keys).
   - **Real-time Audio Client (`src/lib/audio/`)**: Browser `AudioContext` + `AudioWorklet` / `ScriptProcessor` fallback + Web Audio playback queue with instant `interrupt()` gain ramp and buffer clear + Web Speech / MediaRecorder fallback + live canvas waveform & animated reactive Orb.
2. **Backend API & Orchestration (`src/app/api/`, `src/server/`)**:
   - **API Gateway (`src/app/api/**`)**: Zod-validated Next.js Route Handlers with structured error codes, rate limiting, and API key authentication.
   - **Realtime WebSocket Server (`server.ts` + `src/server/realtime/`)**: Custom Node HTTP + `ws` server hosting `/ws/agent` (bidirectional agent orchestration following ElevenLabs' AsyncAPI event semantics: `conversation_initiation_metadata`, `user_transcript`, `agent_response`, `audio`, `interruption`, `client_tool_call`, `client_tool_result`, `guardrail_triggered`, `ping`/`pong`) and `/ws/stt` (streaming transcription). Also provides a WebRTC signaling/token endpoint (`/api/agents/[id]/session-token`) with WebRTC peer negotiation option and seamless WebSocket transport.
   - **Orchestration Engine (`src/lib/orchestrator/`)**: Handles turn lifecycle, barge-in cancellation (`AbortController` per turn + `eventId` monotonicity), Knowledge Base retrieval, Guardrails (input prompt-injection/focus + output policy checks), and Tool Execution (Webhook, Client, System `end_call`/`transfer_call`).
3. **Provider Abstraction Layer (`src/lib/providers/`)**:
   - `TTSProvider`: `ElevenLabsTTSProvider` (calls `api.elevenlabs.io` / residency URLs when `ELEVENLABS_API_KEY` is set) | `OpenAITTSProvider` (when `OPENAI_API_KEY` is set) | `DemoTTSProvider` (synthesizes real playable PCM/WAV speech-cadence audio locally and explicitly flags `mode: "demo"`).
   - `STTProvider`: `ElevenLabsSTTProvider` (Scribe v2) | `OpenAISTTProvider` (Whisper) | `DemoSTTProvider`.
   - `LLMProvider`: `OpenAILLMProvider` | `AnthropicLLMProvider` | `GeminiLLMProvider` | `DemoLLMProvider` (rule/KB-aware deterministic responder labeled `mode: "demo"`).
   - `AudioLabProvider`: `ElevenLabsAudioLabProvider` | `DemoAudioLabProvider` (DSP-based local audio processing for voice changer pitch-shift/formant demo, noise-gate isolator demo, synthesized SFX WAV, and translation/dubbing demo — always labeled `DEMO`).
4. **Data & Storage Layer (`prisma/schema.prisma` + `data/uploads/` & `data/audio/`)**:
   - SQLite via Prisma ORM for zero-friction local execution, designed with relational foreign keys easily portable to PostgreSQL.
   - Local filesystem artifact store (`storage/` outside `public/`, served safely via authenticated `/api/audio/[id]` routes).

---

## 3. Security & Reliability Boundaries
- **Zero Client Secret Exposure**: `ELEVENLABS_API_KEY`, `OPENAI_API_KEY`, and workspace API keys remain strictly server-side. Browser sessions receive short-lived signed session tokens or route through server API/WS endpoints.
- **API Key Hashing**: User-generated platform API keys are generated with `crypto.randomBytes`, displayed once, and stored as SHA-256 hashes with prefix (`sk_el_...`).
- **Rate Limiting & Validation**: In-memory sliding-window rate limiter on generation and auth routes; strict Zod schema validation on all JSON/multipart payloads.
- **Explicit Mode Labeling**: Every API response and UI badge clearly indicates `provider: "elevenlabs" | "openai" | "demo"` and `isDemo: boolean`.
