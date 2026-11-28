# VoxForge External API Dependency Audit & Independence Migration Checklist

**Audit Date:** 2026-11-26  
**Project Root:** `C:\Users\AahanTrikha\Desktop\elevenlabs-platform`  
**Objective:** Achieve 100% independence from hosted AI inference APIs (`ElevenLabs`, `Google Gemini`, `OpenAI`, `Anthropic`) by routing all speech recognition, reasoning/tool calling, speech synthesis, voice profile management, and orchestration through self-hosted `voxforge-*` services executing open-weight models locally.

---

## 1. Preserved Core Infrastructure (Do Not Rebuild)

The following components are original to VoxForge and will be **preserved intact**:
- Authentication, scrypt passwords, sessions, SHA-256 `sk_el_` workspace API keys (`src/lib/auth.ts`, `src/lib/security.ts`, `src/app/settings/page.tsx`) — internal key auth & RBAC stay intact.
- Prisma ORM schema & SQLite (`prisma/schema.prisma`, `src/lib/prisma.ts`) — workspaces, agents, voices, knowledge docs/chunks, tools, conversations, turns, evaluations, usage ledger.
- SSRF guard, webhook HMAC verification (`src/lib/security.ts`), rate limiting, `handleRouteError` (`src/lib/http.ts`).
- Agent orchestrator loop (`src/lib/orchestrator/agentEngine.ts`), lexical Knowledge Base RAG (`src/lib/orchestrator/knowledge.ts`), guardrails (`src/lib/orchestrator/guardrails.ts`), server/client/system tools (`src/lib/orchestrator/tools.ts`).
- Real-time AudioWorklet pipeline (`public/worklets/pcm-capture-processor.js`, `public/worklets/pcm-playback-processor.js`), `BrowserAgentSession`, Canvas `ReactiveOrb` & `LiveWaveform`, UI layout & existing pages.
- Local audio artifact storage (`src/lib/storage.ts`, `src/app/api/audio/[id]/route.ts`).

---

## 2. Exact External API Dependency Inventory

Scanned across `src/`, `server.ts`, `tests/`, `prisma/`, `package.json`, `.env.example`, `vitest.live.config.ts`:

### A. Package & Environment Dependencies
| File | Finding | Migration Action |
|---|---|---|
| `package.json` & `package-lock.json` | `@elevenlabs/elevenlabs-js` (`^2.40.0`) listed in dependencies | [x] Uninstalled `@elevenlabs/elevenlabs-js`; renamed package to `voxforge-platform`; added `services:start` script; kept Prisma/DB intact |
| `.env.example` & `.env` | Defined `ELEVENLABS_API_KEY`, `ELEVENLABS_RESIDENCY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` | [x] Replaced external AI env vars with `VOXFORGE_OFFLINE`, `VOXFORGE_RESIDENCY`, `VOXFORGE_INTERNAL_SECRET`, `VOXFORGE_STT_URL`, `VOXFORGE_TTS_URL`, `VOXFORGE_LLM_URL`, `VOXFORGE_VOICE_URL` |
| `vitest.live.config.ts` | Loaded `.env` for external vendor tests | [x] Repointed `npm run test:live` to offline self-hosted `voxforge-*` integration suite with non-loopback network isolation assertion (`externalFetch=0`) |

### B. Backend Core & Provider Modules
| File | Current External Coupling | Migration Action |
|---|---|---|
| `src/lib/env.ts` | `getElevenLabsBaseUrl()` & `getProviderAvailability()` | [x] Replaced with `getSelfHostedServicesConfig()`, `getInternalServiceHeaders()`, and `getSelfHostedServiceAvailability()` probing `127.0.0.1:8101..8104` |
| `src/lib/providers/types.ts` | `"elevenlabs" \| "openai" \| "anthropic" \| "gemini"` unions | [x] Updated provider unions and `PLATFORM_MODELS` catalog to `"voxforge-stt" \| "voxforge-tts" \| "voxforge-llm" \| "voxforge-voice" \| "demo"` |
| `src/lib/providers/tts.ts` | ElevenLabs `/v1/text-to-speech` & OpenAI TTS | [x] Routed batch & PCM16 streaming (`streamSpeechPcm16`) to authenticated local `voxforge-tts` (`127.0.0.1:8102`) running `Kokoro-82M` FP32 |
| `src/lib/providers/stt.ts` | ElevenLabs Scribe & OpenAI Whisper fetches | [x] Routed batch STT & `buildVoxForgeSttWsUrl()` to authenticated local `voxforge-stt` (`127.0.0.1:8101`) running `faster-whisper` INT8 |
| `src/lib/providers/llm.ts` | `callOpenAI`, `callGemini`, `callAnthropic` | [x] Routed `generateAgentTurn` SSE streaming & multi-hop tool calling to local `voxforge-llm` (`127.0.0.1:8103` -> Vulkan/CPU `llama-server.exe` `Qwen3-1.7B-Q4_K_M`) |
| `src/lib/providers/audioLab.ts` | ElevenLabs Audio Lab REST calls | [x] Migrated to self-hosted local STT -> LLM translation -> Kokoro TTS dubbing/voice-changer & local DSP isolator / Demo SFX |
| `src/lib/orchestrator/agentEngine.ts` | Referenced hosted provider names | [x] Updated defaults/logs while preserving KB RAG, tools, guardrails & turn telemetry |
| `src/server/wsGateway.ts` | Upstream Scribe WS & ElevenLabs env checks | [x] Bridged `/ws/agent` & `/ws/stt` to `buildVoxForgeSttWsUrl()` + streaming `voxforge-tts` PCM16 + barge-in |
| `src/lib/auth.ts` | Seeded `elevenlabs` / `gemini-2.5-flash` rows & `elevenlabs.io` SIP URIs | [x] Updated seeded defaults (`voxforge-tts`, `voxforge-llm`, `qwen3-1.7b-q4_k_m`, `kokoro-82m-onnx-fp32`, `voxforge://` SIP URIs) & migrated `prisma/dev.db` |
| `src/lib/logger.ts` & `src/lib/security.ts` | Redacted `xi-api-key` | [x] Added `x-voxforge-service-token` redaction & VoxForge HMAC webhook docs |

### C. API Routes (`src/app/api/**`)
| Route | External Coupling | Migration Action |
|---|---|---|
| `src/app/api/health/route.ts` | `getProviderAvailability()` | [x] Probes live `getSelfHostedServiceAvailability()` (`services`) |
| `src/app/api/auth/me/route.ts` | Hosted `providers` booleans | [x] Returns self-hosted `services` readiness flags |
| `src/app/api/models/route.ts` | Hosted model IDs | [x] Returns self-hosted `PLATFORM_MODELS` + `services` health |
| `src/app/api/voices/route.ts` | Synced ElevenLabs `/v1/voices` | [x] Syncs from authenticated `voxforge-voice` (`127.0.0.1:8104/v1/voices`) |
| `src/app/api/voices/clone/route.ts` & `design/route.ts` | ElevenLabs IVC `/v1/voices/add` & `eleven_multilingual_v2` | [x] Routes consent-gated cloning (`acoustic_qa` + Kokoro vector) to `voxforge-voice` & design previews to `kokoro-82m-onnx-fp32` |
| `src/app/api/agents/route.ts`, `[id]/route.ts`, `session-token/route.ts` | Checked hosted keys & minted upstream WebRTC token | [x] Validates self-hosted service health in Live Mode (`424` on offline); removed upstream ElevenLabs token call |
| `src/app/api/stt/token/route.ts` | Checked `ELEVENLABS_API_KEY` / `OPENAI_API_KEY` | [x] Validates `voxforge-stt` availability (`424` with `VOXFORGE_STT_URL` if offline) |
| `src/app/api/tts/route.ts`, `stt/route.ts`, `audio-lab/*/route.ts` | Referenced hosted model IDs & providers | [x] Updated schemas/defaults to `voxforge-tts`, `voxforge-stt`, `kokoro-82m-onnx-fp32`, `faster-whisper-base`, `voxforge-*-v1` |
| `src/app/api/telephony/*` | `elevenlabs-signature` & `wss://...elevenlabs.io` | [x] Uses `x-voxforge-signature` webhook header & `voxforge://in-residency/...` bridge metadata |

### D. UI Pages & Tests
| File | Current Coupling | Migration Action |
|---|---|---|
| `src/app/layout.tsx`, `page.tsx`, `src/components/AppShell.tsx` | Displayed ElevenLabs/OpenAI/Gemini indicators | [x] Updated sidebar badge (`SELF-HOSTED` / `DEMO / OFFLINE`) and dashboard service pills (`STT`, `TTS`, `LLM`, `Voice Engine`) |
| `src/app/agents/page.tsx` & `src/app/agents/[id]/page.tsx` | Listed Gemini/OpenAI/Claude/Scribe & "EL: Ready" badge | [x] Updated selectors to `Qwen3-1.7B`, `Qwen3-0.6B`, `Kokoro-82M FP32/INT8`, `VoxForge faster-whisper` & normalized legacy rows on load |
| `src/app/speech-studio/page.tsx`, `audio-lab/page.tsx`, `voices/page.tsx`, `settings/page.tsx` | Mentioned `ElevenLabs`, `Scribe`, `api.*.elevenlabs.io` | [x] Updated UI labels, formats (`wav`/`pcm_16000`/`pcm_24000`), and local cluster residency options |
| `tests/platform.test.ts`, `tests/agent-lifecycle.test.ts`, `tests/live/live.integration.test.ts` | Tested hosted URLs & vendor APIs | [x] Updated unit/lifecycle tests & executed full offline integration verification (`externalFetch=0`). See [`NETWORK_INDEPENDENCE.md`](model-development/NETWORK_INDEPENDENCE.md) |
