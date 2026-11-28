# ElevenLabs Official GitHub Repository Analysis

**Research Date:** 2026-11-26  
**Inspected GitHub Organization:** `https://github.com/elevenlabs` (35+ public repositories observed via GitHub API)

---

## 1. Inspected Repositories & Commit Provenance

| Repository | URL | Inspected Commit SHA | Last Commit Date | Primary Language | Role |
|---|---|---|---|---|---|
| `elevenlabs-python` | https://github.com/elevenlabs/elevenlabs-python | `a902350ee5da5a9dcffd03fd586766b0aef9d722` | 2026-11-24 13:54:08 +0100 | Python | Official Fern-generated Python SDK + custom realtime/ConvAI wrappers |
| `elevenlabs-js` | https://github.com/elevenlabs/elevenlabs-js | `6c6b8e22464ece237f360f761a96fad487e2a303` | 2026-11-24 13:53:59 +0100 | TypeScript | Official Fern-generated JS/TS SDK + Agent-as-Code / Workflow / Webhooks / Realtime wrappers |
| `packages` | https://github.com/elevenlabs/packages | `57d8e25100258f0fa26b5f6721b359c59fa47817` | 2026-11-26 05:27:59 -0500 | TypeScript | Monorepo for `@elevenlabs/types` (AsyncAPI), `@elevenlabs/client`, `@elevenlabs/react`, `@elevenlabs/react-native`, `convai-widget-core/embed` |
| `examples` | https://github.com/elevenlabs/examples | `07454da05a9265bb008a5024771cf51ae2f66eb3` | 2026-10-23 13:48:30 -0500 | TypeScript / Python | Prompt-driven Next.js, Expo, TS, and Python quickstarts across TTS, STT, Agents, Guardrails, Speech Engine, Music, SFX, Dubbing, Voice Isolator |
| `ui` | https://github.com/elevenlabs/ui | `1909af6b522dc97f2ec8f49230be2e9a1a7f6e7e` | 2026-11-17 00:42:47 +0100 | TypeScript | Open-source `shadcn/ui` component registry for voice/audio/agent UIs |
| `elevenlabs-mcp` | https://github.com/elevenlabs/elevenlabs-mcp | `c6dc1688ead5e0e67cdcaa5e336bed647019340c` | 2026-08-20 18:12:09 +0100 | Python | Official FastMCP server exposing 20+ ElevenLabs tools to AI agents |

### Additional Notable `github.com/elevenlabs` Org Repositories (Verified via GitHub API)
- Multi-language SDKs: `elevenlabs-swift-sdk`, `elevenlabs-flutter`, `elevenlabs-android`, `elevenlabs-dotnet`, `elevenlabs-java`, `elevenlabs-go`, `elevenlabs-php`, `elevenlabs-ruby`, `elevenlabs-rust`, `unity`
- Tooling & Apps: `cli` (Rust CLI), `skills` (Agent skills), `plugin`, `plugins`, `powers`, `elevenlabs-n8n`, `elevenlabs-nextjs-starter`, `captions.events`, `eleven.shopping`, `elevenlabs-agents-mcp-app`, `opuspy` (C++ Opus codec for Python).

---

## 2. Deep Dive by Repository

### 2.1 `elevenlabs/elevenlabs-python` (`a902350e...`)
- **Architecture**: Hybrid of **Fern-generated** typed REST resources (`src/elevenlabs/base_client.py` + `src/elevenlabs/<resource>/`) and **hand-written wrappers**:
  - `src/elevenlabs/client.py`: `ElevenLabs(BaseElevenLabs)` and `AsyncElevenLabs(AsyncBaseElevenLabs)` exposing `text_to_speech`, `webhooks`, `music`, `speech_to_text`, `speech_engine`, `flows`, `conversational_ai`.
  - `src/elevenlabs/environment.py`: Explicit regional environments: `PRODUCTION` (`api.elevenlabs.io`), `PRODUCTION_US` (`api.us.elevenlabs.io`), `PRODUCTION_EU` (`api.eu.residency.elevenlabs.io`), `PRODUCTION_INDIA` (`api.in.residency.elevenlabs.io`), `PRODUCTION_SINGAPORE` (`api.sg.residency.elevenlabs.io`).
  - `src/elevenlabs/realtime_tts.py`: `RealtimeTextToSpeechClient` implementing WebSocket TTS input streaming (`/v1/text-to-speech/{voice_id}/stream-input`), including `text_chunker()` (splits on punctuation boundaries), `generation_config: { chunk_length_schedule: [50] }`, and base64 chunk decoding.
  - `src/elevenlabs/conversational_ai/conversation.py` (1,478 lines): Full sync & async `Conversation` session manager over WebSockets (`websockets`), managing `AudioInterface` / `AsyncAudioInterface`, `ClientTools` (dedicated background `asyncio` event loop + `ThreadPoolExecutor`), `_last_interrupt_id` gating, `DisconnectionDetails`, `contextual_update`, `multimodal_message`, and `on_prem_config`.
  - `src/elevenlabs/conversational_ai/default_audio_interface.py`: PyAudio 16kHz mono PCM16 capture (4,000 frames = 250ms buffer) and queued output thread (1,000 frames = 62.5ms) with `interrupt()` queue draining.
  - `src/elevenlabs/conversational_ai/`: Sub-resources for `agents` (`branches`, `deployments`, `drafts`, `hold_audio`, `knowledge_base`, `merge_proposals`, `procedures`, `subagents`, `summaries`, `versions`), `analytics`, `batch_calls`, `conversations`, `exotel`, `mcp_servers`, `outbound_campaigns`, `phone_numbers`, `secrets`, `sip_trunk`, `tests`, `tools`, `triage_tickets`, `twilio`, `whatsapp`, `whatsapp_accounts`.
- **Error Handling & Retries**: `ApiError(headers, status_code, body)` in `core/api_error.py`; `OMIT` sentinel distinguishes omitted vs. explicit `None` fields.

### 2.2 `elevenlabs/elevenlabs-js` (`6c6b8e22...`)
- **Architecture**: Fern-generated TypeScript SDK (`src/Client.ts`, `src/api/resources/`, `src/serialization/`) wrapped by `src/wrapper/ElevenLabsClient.ts`.
- **Notable Custom Modules**:
  - `src/core/fetcher/requestWithRetries.ts`: Retries on HTTP `408`, `429`, `>= 500` (default 2 retries), honoring `Retry-After` (seconds or HTTP date) and `X-RateLimit-Reset` headers, falling back to exponential backoff (`1000 * 2^attempt` capped at 60s) with ±20% jitter.
  - `src/wrapper/webhooks.ts`: `WebhooksClient.constructEvent(rawBody, sigHeader, secret)` validates `ElevenLabs-Signature` (`t=<unix>,v0=<hex>`), enforces a 30-minute replay tolerance window, and verifies HMAC-SHA256 over `${timestamp}.${rawBody}` via Web Crypto API.
  - `src/wrapper/agents/`: **Agents-as-Code** framework (`Agent.ts`, `AgentProject.ts`, `push.ts`, `Tool.ts`, `Workflow.ts`, `WorkflowGraph.ts`) allowing declarative agent definitions, tool definitions (webhook/client/system), and DAG/state-machine workflows (`converse`, `when`, `tool`, `transfer`, `end`) to be validated and pushed via API.
  - `src/wrapper/realtime/connection.ts`: Node/browser Scribe v2/v3 realtime WebSocket client with typed event emitter (`RealtimeEvents`).

### 2.3 `elevenlabs/packages` (`57d8e251...`)
- **Monorepo Structure**:
  - `packages/types/schemas/agent.asyncapi.yaml` (1,932 lines) & `scribe.asyncapi.yaml` (871 lines): Source-of-truth AsyncAPI 2.6.0 contracts generating TypeScript incoming/outgoing wire types.
  - `packages/client/`: Core browser/RN/Node Conversational AI & Scribe SDK:
    - `ConnectionFactory.ts`: Selects `WebRTCConnection` (LiveKit `wss://livekit.rtc.elevenlabs.io` or residency LiveKit URL) vs `WebSocketConnection` (`wss://.../v1/convai/conversation?agent_id=...` with subprotocols `["convai", "bearer.<token>"]`). Defaults to WebRTC for voice sessions and WebSocket for `textOnly`, `signedUrl`, or custom `orchestrator`.
    - `BaseConversation.ts` (954 lines) & `VoiceConversation.ts`: Shared state machine (`connecting`, `connected`, `disconnecting`, `disconnected`), mode (`listening`, `speaking`), `ClientToolsConfig`, `MCPToolApproval` ledger (`pending` -> `settled` / `stale` to prevent duplicate approvals), `throttledUserActivity` (1000ms), `AudioWorkletConfig`.
    - `platform/web/input.ts` & `output.ts` + `worklets/`: Production Web Audio pipeline using `rawAudioProcessor.js` (with inline μ-law encoder & RMS volume) and `audioConcatProcessor.js` (with μ-law decoder, chunk metadata tracking, and `libsamplerate` WASM resampling fallback), plus hidden `<audio>` + `MediaStreamDestination` for `setSinkId()` and iOS 100ms silent priming.
  - `packages/react/`: Granular React context split (`ConversationStatus`, `ConversationMode`, `ConversationInput`, `ConversationControls`, `ConversationFeedback`, `useConversation`, `useScribe`) to minimize unnecessary re-renders.
  - `packages/convai-widget-core/` & `convai-widget-embed/`: Shadow-DOM embeddable web component widget (`<elevenlabs-convai>`) with orb, markdown, rich content, and file upload.
  - `examples/agent-testbench/`: TanStack/Vite app for testing agents with dynamic variables, overrides, and live event inspection.

### 2.4 `elevenlabs/examples` (`07454da0...`)
- Prompt-driven template system (`PROMPT.md` + `setup.sh` + runnable `example/`) covering Next.js, Expo, TypeScript, and Python:
  - `agents/nextjs/quickstart`, `agents/nextjs/guardrails` (demonstrates `platformSettings.guardrails` v1 with `focus`, `promptInjection`, and custom blocking LLM policy + `guardrail_triggered`), `agents/nextjs/openai-realtime` (OpenAI Realtime SDK compatibility).
  - `speech-engine/nextjs/quickstart`: Demonstrates ElevenLabs **Speech Engine** — bringing your own LLM over a WebSocket server while ElevenLabs handles WebRTC/audio/TTS/ASR.
  - `speech-to-text/nextjs/realtime`: Single-use token endpoint (`tokens.singleUse.create("realtime_scribe")`) + live mic transcription.
  - `text-to-speech/nextjs/quickstart`, `voice-isolator/`, `dubbing/`, `sound-effects/`, `music/`.

### 2.5 `elevenlabs/ui` (`1909af6b...`)
- Built on Next.js + Tailwind CSS + Radix/`shadcn/ui` + Three.js (`@react-three/fiber`, `@react-three/drei`).
- Key reusable components in `apps/www/registry/elevenlabs-ui/ui/`: `orb.tsx`, `waveform.tsx`, `live-waveform.tsx`, `bar-visualizer.tsx`, `audio-player.tsx`, `scrub-bar.tsx`, `conversation.tsx`, `conversation-bar.tsx`, `message.tsx`, `transcript-viewer.tsx`, `mic-selector.tsx`, `voice-button.tsx`, `voice-picker.tsx`, `speech-input.tsx`.

### 2.6 `elevenlabs/elevenlabs-mcp` (`c6dc1688...`)
- FastMCP Python server (`elevenlabs_mcp/server.py`, 1,544 lines; `convai.py`) wrapping `ElevenLabs` Python SDK.
- Exposes cost-annotated tools: `text_to_speech`, `speech_to_text`, `text_to_sound_effects`, `search_voices`, `list_models`, `get_voice`, `voice_clone`, `isolate_audio`, `check_subscription`, `create_agent`, `add_knowledge_base_to_agent`, `list_agents`, `get_agent`, `get_conversation`, `simulate_conversation`, `list_conversations`, `speech_to_speech`, `text_to_voice`, `create_voice_from_preview`, `make_outbound_call`, `search_voice_library`, `list_phone_numbers`, `play_audio`, `compose_music`, `create_composition_plan`, `video_to_music`, `upload_music_for_inpainting`.
- Supports `ELEVENLABS_API_RESIDENCY` origin switching and `ELEVENLABS_MCP_OUTPUT_MODE` (`files`, `resources`, `both`).

---

## 3. Publicly Implemented vs. Hosted-Only Boundary

| Feature Area | Implemented in Public Repos | Hosted / Proprietary Only |
|---|---|---|
| **HTTP/WS/WebRTC Client Protocols** | Full REST types, `agent.asyncapi.yaml`, `scribe.asyncapi.yaml`, `WebSocketConnection`, `WebRTCConnection`, `realtime_tts` | Server-side orchestrator, LiveKit SFU media server, TTS/ASR GPU inference clusters |
| **Audio Worklets & Resampling** | `rawAudioProcessor.js`, `audioConcatProcessor.js`, `libsamplerate` loader, μ-law codec | Server-side noise cancellation / telephony transcoding |
| **Agent Config & Workflows** | Complete JSON schemas, `Agent.ts` & `Workflow.ts` builders, `guardrails` config | Server-side semantic turn-prediction model, Guardrails 2.0 inference, RAG vector index |
| **UI Components** | Complete React + Three.js component library (`elevenlabs/ui`) and Shadow DOM widget | ElevenLabs Dashboard web application (`elevenlabs.io/app`) |
| **Telephony** | Twilio/SIP/Exotel REST bindings & outbound triggers | Hosted SIP media servers (`sip.rtc.*.elevenlabs.io`) & Exotel/Ozonetel media relays |
