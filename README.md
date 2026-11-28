# VoxForge — Independent Self-Hosted Voice AI Platform

An independent, full-stack Voice AI platform built with Next.js 15, TypeScript, Prisma, custom WebSockets (`/ws/agent`, `/ws/stt`), browser `AudioWorklet` PCM16 streaming, and **100% self-hosted open-weight AI microservices** — operating completely offline with zero external hosted AI inference APIs.

> **Architecture & Verification Documentation:**
> - Network independence & offline benchmark proof: [`research/model-development/NETWORK_INDEPENDENCE.md`](research/model-development/NETWORK_INDEPENDENCE.md)
> - Production readiness audit: [`research/PRODUCTION_READINESS_AUDIT.md`](research/PRODUCTION_READINESS_AUDIT.md)
> - External API removal & migration checklist: [`research/MIGRATION_CHECKLIST.md`](research/MIGRATION_CHECKLIST.md)
> - Hardware audit & proprietary model roadmap: [`research/model-development/HARDWARE_AUDIT.md`](research/model-development/HARDWARE_AUDIT.md), [`PROPRIETARY_MODEL_ROADMAP.md`](research/model-development/PROPRIETARY_MODEL_ROADMAP.md)

---

## Architecture & Self-Hosted Inference Stack

- **Web App & Orchestrator (`src/`, `server.ts`, `src/server/wsGateway.ts`):** Next.js 15 (App Router, Tailwind CSS), Canvas Reactive Orb & Waveforms, browser `AudioWorklet` PCM16 capture/playback (`public/worklets/`), SQLite via Prisma ORM (`prisma/schema.prisma`), fail-closed `401` API auth & `1008` WS auth, SSRF-guarded webhook tools, BM25-style Knowledge Base RAG, and guardrails.
- **Self-Hosted Microservices (`services/`):** Authenticated via `x-voxforge-service-token` (`VOXFORGE_INTERNAL_SECRET`) over `127.0.0.1`:
  - `voxforge-stt` (`127.0.0.1:8101`): `faster-whisper-base` (`CTranslate2` INT8 on CPU) for batch `POST /v1/stt` and streaming `/ws/stt`.
  - `voxforge-tts` (`127.0.0.1:8102`): `Kokoro-82M` (`kokoro-v1.0.onnx` FP32 + `voices-v1.0.bin`) supporting English & Hindi batch WAV synthesis and `16kHz` PCM16 sentence/clause chunk streaming.
  - `voxforge-llm` (`127.0.0.1:8103` -> `llama-server.exe` on `8113`): Local `Qwen3-1.7B-Q4_K_M.gguf` running on Vulkan GPU (`NVIDIA Quadro P520`) / CPU AVX2 with OpenAI-compatible SSE streaming and multi-hop function calling (`--jinja`).
  - `voxforge-voice` (`127.0.0.1:8104`): Preset voice catalog, deterministic Kokoro speaker style vector blending (`/v1/voices/design`), and consent-gated acoustic QA (`/v1/voices/clone`).
  - **Strict Live vs. Demo Separation:** Selecting `Live Mode` requires active local `voxforge-*` services and returns explicit HTTP `424` diagnostics if offline (`VOXFORGE_*_URL`); `Demo Mode` provides an isolated procedural synthesizer for quick UI previewing.

---

## Local Setup & Running Offline

```bash
npm install
npx prisma generate
npx prisma db push
npm run db:seed
```

Start the self-hosted inference stack and Next.js server in two terminals:

```bash
# Terminal 1 — Boot self-hosted STT, TTS, LLM (llama-server), and Voice Engine
npm run services:start

# Terminal 2 — Boot Next.js UI & WebSocket Gateway
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Environment Variables (`.env`)

See `.env.example` — zero external AI keys required:
- `DATABASE_URL` — SQLite path (`file:./dev.db`)
- `SESSION_SECRET` — HMAC secret for session & ephemeral WS tokens
- `VOXFORGE_OFFLINE="1"` — Locks Hugging Face / local runtime hubs strictly offline
- `VOXFORGE_RESIDENCY="in-residency"` — Data sovereignty tag (`in-residency` | `global` | `us` | `eu-residency` | `sg-residency`)
- `VOXFORGE_INTERNAL_SECRET` — Shared secret sent via `x-voxforge-service-token`
- `VOXFORGE_STT_URL` / `VOXFORGE_TTS_URL` / `VOXFORGE_LLM_URL` / `VOXFORGE_VOICE_URL` — Internal inference URLs (`127.0.0.1:8101..8104`)
- `WEBHOOK_SIGNING_SECRET` — Fail-closed HMAC webhook verifier (`x-voxforge-signature` header)

---

## Tests & Verification

```bash
npm run typecheck   # TypeScript verification (0 errors)
npm test            # Isolated unit, security & mocked WS lifecycle suite (18 passed)
npm run build       # Production Prisma + Next.js build (35 routes)
npm run test:live   # Full offline self-hosted inference E2E test suite (6 passed, externalFetch=0)
```
