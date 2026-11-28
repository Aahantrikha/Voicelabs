# ElevenLabs Product Analysis

**Research Date:** 2026-11-26  
**Primary References Inspected:**
- `https://elevenlabs.io/india` (live public HTML fetched 2026-11-26, 615,596 bytes)
- ElevenLabs Developer Docs (`https://elevenlabs.io/docs`)
- Official GitHub Repositories (`elevenlabs-python`, `elevenlabs-js`, `packages`, `examples`, `ui`, `elevenlabs-mcp`, `elevenlabs` GitHub org)

> **Methodology & Epistemic Rule:** Every finding below distinguishes **Verified** (directly observed in public HTML, AsyncAPI schemas, or official SDK/MCP source code), **Inferred** (architectural or UX behavior deduced from SDK contracts, examples, or docs), and **Unknown** (proprietary server internals not observable from public interfaces).

---

## 1. Executive Summary

ElevenLabs operates as a **dual-pillar Voice & Audio AI platform**:
1. **Creative Audio Platform**: Text-to-Speech (TTS), Speech-to-Text (Scribe STT), Voice Library & Voice Cloning (Instant & Professional), Voice Design (Text-to-Voice), Voice Changer (Speech-to-Speech), Voice Isolator, Dubbing, Sound Effects, Music Generation (`music_v1`/`music_v2` with composition plans & inpainting), and Text-to-Dialogue.
2. **ElevenAgents (Conversational AI Platform)**: End-to-end real-time voice and chat agent orchestration supporting WebRTC (LiveKit) and WebSocket transports, pluggable LLMs, Scribe ASR, Flash/Turbo/v3 TTS, visual/code workflow graphs, client/server/MCP/system tools, Knowledge Base (full-context & RAG), Guardrails 2.0, simulation testing, analytics, and enterprise telephony (Twilio, SIP trunking, Exotel, Ozonetel, Plivo).

---

## 2. India Market & Enterprise Positioning (`https://elevenlabs.io/india`)

### Observations (Verified)
From `https://elevenlabs.io/india`:
- **Headline & Value Proposition**: *"Human-Quality Voice AI for Indian Languages"* / *"ElevenLabs for Indian Enterprises — Voice AI that sounds like India - and scales with it."*
- **Model Promotion**: Banner highlights **Eleven v4** (*"Meet Eleven v4, our most emotive model yet"*).
- **Voice Library & Indian Languages**: Advertises **10,000+ voices** including **12 Indian languages and accents** (e.g., Hindi, Hinglish, Marathi, Tamil, Telugu, Bengali) with showcase voice cards (e.g., *Anika - Customer Care Agent*, *Raju - Natural Conversationalist*).
- **India Data Residency**: Dedicated residency endpoint `wss://api.in.residency.elevenlabs.io` / `https://api.in.residency.elevenlabs.io` and LiveKit RTC endpoint `wss://livekit.rtc.in.residency.elevenlabs.io` (verified in `packages/client/src/utils/location.ts` and `elevenlabs-python/src/elevenlabs/environment.py`), plus India SIP origination URI `sip.rtc.in.residency.elevenlabs.io:5060;transport=tcp` (documented in Plivo/ElevenLabs docs).
- **Target Industry Verticals**:
  1. **Financial Services**: Collections, payment reminders, account balance/transaction queries, card/loan/credit servicing.
  2. **E-Commerce & Retail**: Order tracking, delivery updates, returns/refund initiation, product discovery, cart abandonment recovery.
  3. **Telecom**: Self-service support, intelligent call routing/deflection, outage notifications, internal service desk.
  4. **Healthcare**: Appointment scheduling/reminders, patient intake/triage, post-visit follow-ups, billing/insurance support.
- **India-Native Telephony**: Direct integrations highlighted for **Ozonetel**, **Exotel**, and **Plivo** alongside customer case studies (Meesho, Kuku FM, PocketFM, Cars24, hoichoi, TVS Motor Company).

### Confidence
- Page copy, residency URLs, telephony partners: **Verified**
- Internal TRAI/DLT routing infrastructure inside ElevenLabs cloud: **Unknown** (proprietary backend)

---

## 3. Product Module Deep Dive

### A. Text-to-Speech (TTS)
- **What it does**: Converts text (batch, HTTP stream, or bidirectional WebSocket input streaming) into speech across 29–32+ languages with selectable models, voice settings, pronunciation dictionaries, and optional character-level alignment timestamps.
- **User Interaction (Inferred from SDKs & `examples/text-to-speech`)**:
  - User enters text (or multi-speaker tags/script), selects a voice from My Voices / Voice Library, chooses a model (`eleven_v3`, `eleven_multilingual_v2`, `eleven_flash_v2_5`, `eleven_turbo_v2_5`, `eleven_flash_v2`, `eleven_turbo_v2`; `eleven_v4` promoted on web), tunes sliders (`stability`, `similarity_boost`, `style`, `speed`, `use_speaker_boost`), picks output format (`mp3_44100_128`, `pcm_16000`, `ulaw_8000`, `opus_48000_*`, etc.), generates audio, plays/scrubs waveform, downloads, and browses generation history (`/v1/history`).
- **Internal Mechanics (Verified from `elevenlabs-python/src/elevenlabs/realtime_tts.py`)**:
  - WebSocket TTS streaming connects to `wss://.../v1/text-to-speech/{voice_id}/stream-input?model_id=...&output_format=...`.
  - Initializes with `text: " "`, `try_trigger_generation: true`, `voice_settings`, and `generation_config: { chunk_length_schedule: [50] }`.
  - Client `text_chunker` buffers incoming LLM token streams until punctuation/word boundaries (`(".", ",", "?", "!", ";", ":", "—", "-", "(", ")", "[", "]", "}", " ")`) and emits chunks with `try_trigger_generation: true`, ending with `{"text": ""}` to flush remaining audio.
  - Returns base64-encoded audio frames (and optional alignment metadata).
- **Proposed Implementation Approach**:
  - Abstract `TTSProvider` with an ElevenLabs REST/WebSocket adapter (when `ELEVENLABS_API_KEY` is configured), optional OpenAI TTS adapter, and a deterministic Demo Mode audio synthesizer (generating real playable WAV speech-cadence/formant/tone or Web Speech API preview + metadata, clearly marked `DEMO_MODE`). Persist generation history and audio files locally with SQLite metadata.
- **Confidence**: Wire protocol & SDK parameters **Verified**; internal neural acoustic/vocoder architecture **Unknown**.

### B. Speech-to-Text (STT — Scribe)
- **What it does**: Transcribes recorded audio/video files (`scribe_v2` / `scribe_v3`) and live microphone/audio streams (`wss://api.elevenlabs.io/v1/speech-to-text/realtime`) with partial/committed transcripts, word & character timestamps, speaker diarization (up to 32 speakers), speaker merging/naming, audio event tagging (`laughter`, `footsteps`), keyterm biasing, entity detection, and PII redaction.
- **User Interaction**: Upload file or record live microphone -> toggle diarization, timestamps, language code, keyterms, entity detection/redaction -> view real-time partial vs. committed transcript with speaker badges and clickable word timestamps.
- **Internal Mechanics (Verified from `scribe.asyncapi.yaml` & `packages/client/src/scribe/connection.ts`)**:
  - Browser acquires a single-use token via server route `elevenlabs.tokens.singleUse.create("realtime_scribe")` (`examples/speech-to-text/nextjs/realtime/example/app/api/scribe-token/route.ts`).
  - Client streams `input_audio_chunk` (`audio_base_64`, `commit`, `sample_rate`, `previous_text`).
  - Server supports `manual` or `vad` commit strategies (`vad_silence_threshold_secs`, `vad_threshold`, `min_speech_duration_ms`, `min_silence_duration_ms`).
  - Server emits `session_started`, `partial_transcript`, `final_transcript`, `final_transcript_with_timestamps`, `committed_transcript`, `committed_transcript_with_timestamps`, `committed_transcript_entities`, `edited_transcript`, `redacted_transcript`, `diarized_transcript`, `speakers_merged`, `speaker_names`, and granular error types (`auth_error`, `quota_exceeded`, `commit_throttled`, `rate_limited`, `insufficient_audio_activity`, etc.).
- **Proposed Implementation Approach**:
  - Implement `STTProvider` supporting ElevenLabs Scribe v2 (batch upload + realtime single-use token) and OpenAI Whisper/Audio API or browser Web Speech / local Demo Mode fallback, storing transcripts with word-level segments and speaker labels in SQLite.
- **Confidence**: Wire events & token flow **Verified**; Scribe model internals **Unknown**.

### C. Voice Library, Voice Design & Voice Cloning
- **What it does**:
  - **Voice Library (`GET /v1/shared-voices`, `GET /v1/voices`)**: Categorized/searchable catalog with metadata (`gender`, `age`, `accent`, `use_case`, `verified_languages`, `preview_url`, `category`).
  - **Voice Design (`text_to_voice`)**: Generates 3 voice previews from a natural-language description (`voice_description` + optional text), then saves a chosen `generated_voice_id` into the user's library (`elevenlabs_mcp/server.py` lines 1074-1132).
  - **Instant Voice Cloning (IVC)** (`client.voices.ivc.create`): Clones from 1–3 minutes of audio samples.
  - **Professional Voice Cloning (PVC)**: Fine-tunes on 1–3 hours of clean speech with mandatory spoken verification phrases.
- **Consent & Safety**: Explicit legal authorization & speaker consent confirmation required before cloning; verification challenges for high-fidelity cloning.
- **Proposed Implementation Approach**:
  - Build a searchable Voice Library catalog (seeded with curated voices + synced ElevenLabs voices if API key present), Voice Design preview flow, and an IVC Voice Cloning workspace requiring an explicit consent attestation checkbox, sample audio validation (duration/size/MIME), and audit log storage.
- **Confidence**: API endpoints, metadata fields, and preview workflow **Verified**; PVC fine-tuning pipeline **Inferred/Unknown**.

### D. Conversational AI / ElevenAgents
- **What it does**: Full-stack voice/chat agents combining ASR + Turn-Taking + LLM + Tools/KB/Workflows + Guardrails + TTS over WebRTC (LiveKit) or WebSocket.
- **Complete End-to-End Lifecycle (Verified via `agent.asyncapi.yaml`, `packages/client`, `elevenlabs-python`)**:
  1. User speaks into mic -> Browser captures audio (`AudioContext` + `rawAudioProcessor` AudioWorklet + optional `libsamplerate` resampling to 16kHz PCM16 or μ-law) or LiveKit WebRTC `LocalAudioTrack`.
  2. Client streams `user_audio_chunk` (or RTP audio) to Orchestrator.
  3. Orchestrator runs VAD (`vad_score`) & Scribe ASR -> emits `tentative_user_transcript` & `user_transcript` + internal turn-probability prediction.
  4. If user speaks while agent is outputting audio -> Orchestrator emits `interruption` (`event_id`). Client updates `lastInterruptTimestamp`, drops any incoming audio with `event_id <= lastInterruptTimestamp`, triggers `output.interrupt()` (worklet clears queued buffers + `gain.exponentialRampToValueAtTime` fade-out), and may receive `agent_response_correction` truncating what the user actually heard.
  5. Conversation Orchestrator checks Knowledge Base (full context or RAG retrieval), evaluates Workflow graph/subagent transitions, applies Input Guardrails (focus / prompt-injection), and streams prompt + history + dynamic variables + tools to the configured LLM.
  6. If LLM invokes a tool:
     - **Server/Webhook tool**: Orchestrator executes HTTP call server-side (`agent_tool_request` / `agent_tool_response`).
     - **Client tool**: Orchestrator sends `client_tool_call` (`tool_name`, `tool_call_id`, `parameters`); client runs local handler and replies with `client_tool_result`.
     - **MCP tool**: Orchestrator calls connected MCP server, optionally emits `mcp_tool_call` with `state: "awaiting_approval"` and waits for `mcp_tool_approval_result`.
     - **System tools**: `end_call`, `transfer_to_number`, `language_detection`, `skip_turn`, `play_dtmf`, `voicemail_detection`, `update_state`, agent-to-agent transfer.
  7. Output Guardrails validate the agent response (`guardrail_triggered` can block or `end_call`).
  8. Text response streams into TTS (`agent_chat_response_part` / `agent_response`) -> synthesized audio chunks (`audio` with `event_id` and character `alignment`) stream back -> client `audioConcatProcessor` AudioWorklet plays audio seamlessly and emits `chunk_start` / `process` events for lip-sync/orb state (`listening` / `talking` / `thinking`).
- **Confidence**: Client/Orchestrator protocol, audio worklets, LiveKit usage, tools, guardrails config **Verified**; internal server turn-prediction model & enclave orchestration **Inferred/Unknown**.

### E. Telephony & Enterprise Integrations
- **What it does**: Connects ElevenAgents to PSTN/SIP networks for inbound/outbound calling, batch outbound campaigns, cold/warm call transfers (`SIP REFER` or conference), CRM/webhook triggers, call recording, PII deletion / Zero Retention Mode (HIPAA), and multi-branch agent deployments.
- **India-Specific Telephony (Verified from docs & SDK)**:
  - **Exotel**: `elevenlabs-python/src/elevenlabs/conversational_ai/exotel/` + Exotel Voicebot applet WebSocket streaming (`wss://api.in.residency.elevenlabs.io/v1/convai/conversation/exotel`) and Connect API (`api.in.exotel.com` / `api.exotel.com`).
  - **Ozonetel**: SIP trunking integration with existing Ozonetel DIDs and India residency routing.
  - **Plivo**: Zentrunk SIP origination (`sip.rtc.in.residency.elevenlabs.io:5060;transport=tcp`) & termination URIs, IP ACL / SIP digest auth, Indian number KYC compliance.
  - **Global / Twilio**: `conversational_ai/twilio/` and `conversational_ai/sip_trunk/` SDK modules (`make_outbound_call` in `elevenlabs_mcp/server.py`).
- **Confidence**: SDK modules & residency/SIP configurations **Verified**; internal SIP media gateway implementation **Inferred**.

### F. Audio & Creative Tools
- **Voice Changer (Speech-to-Speech)**: `eleven_multilingual_sts_v2` transforms input voice audio to target voice preserving prosody/emotion (`examples/voice-changer`, `elevenlabs_mcp/server.py`).
- **Voice Isolator**: `audio_isolation.convert` strips background noise/music from speech (`examples/voice-isolator`).
- **Dubbing**: `dubbing.project.create` translates & dubs audio/video into target languages (`examples/dubbing`).
- **Sound Effects (`text_to_sound_effects`)**: Text prompt + duration (0.5–5s in MCP, up to 22–30s in API) + `loop` flag.
- **Music (`music_v1` / `music_v2`)**: Prompt or structured `CompositionPlan` (`chunks` of `GenerationChunk` / `AudioRefChunk` for inpainting, `force_instrumental`, `seed`), `create_composition_plan`, `video_to_music`, `upload_music_for_inpainting`.
- **Text-to-Dialogue (`text_to_dialogue`)**: Multi-speaker scripted dialogue synthesis (`eleven_v3`).
- **Phasing Decision**:
  - **Phase 1–4 (Core Platform)**: Workspace/Auth, TTS Speech Studio, Voice Agents (real-time WebSocket + WebRTC-ready architecture, tools, KB, guardrails, logs).
  - **Phase 5 (Enterprise)**: Telephony integration architecture (Twilio/SIP/Exotel/Ozonetel/Plivo configs + outbound/transfer simulator), Usage Analytics, API Keys, Org/Workspace settings.
  - **Phase 6 (Additional Audio Modules)**: STT (Scribe workspace), Voice Cloning with consent gate, Voice Changer, Voice Isolator, Sound Effects, Dubbing.

---

## 4. Observable UX & Navigation Patterns

Based on `elevenlabs.io/india`, `elevenlabs/ui` (`apps/www/registry/elevenlabs-ui/ui/`), `examples/`, and `packages/examples/agent-testbench/`:
- **Workspace Shell**: Left sidebar grouping **Creative Platform** (Text to Speech, Speech to Text, Voice Changer, Sound Effects, Dubbing, Voices) and **Agents Platform** (Agents, Knowledge Base, Tools, Phone Numbers, Conversations/Logs, Analytics) plus bottom **Usage / API Keys / Settings / Residency** selector.
- **Component Patterns (`elevenlabs/ui`)**:
  - `orb.tsx`: Three.js Perlin-noise WebGL shader orb reacting to `agentState` (`null | "thinking" | "listening" | "talking"`) and live audio volume.
  - `live-waveform.tsx` & `waveform.tsx`: Real-time canvas/bar audio visualizers.
  - `audio-player.tsx` & `scrub-bar.tsx`: Custom timeline scrubbing, playback speed, download button.
  - `conversation.tsx`, `conversation-bar.tsx`, `message.tsx`, `transcript-viewer.tsx`: Auto-scrolling transcript with word-level playback highlighting, mic selector (`mic-selector.tsx`), voice button (`voice-button.tsx`), and voice picker (`voice-picker.tsx`).
  - `agent-testbench` (`packages/examples/agent-testbench/`): Split view with live conversation stage + collapsible right config sidebar (dynamic variables, overrides, device controls, live event log table).
