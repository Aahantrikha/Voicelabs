# Agent Orchestration & Lifecycle Specification

**Research Date:** 2026-11-26  
**Primary Sources:** `packages/types/schemas/agent.asyncapi.yaml`, `packages/client/src/BaseConversation.ts`, `elevenlabs-python/src/elevenlabs/conversational_ai/conversation.py`, `elevenlabs-js/src/wrapper/agents/agent/Agent.ts`, `elevenlabs-js/src/wrapper/agents/workflow/Workflow.ts`, `examples/agents/nextjs/guardrails/`

---

## 1. Agent Configuration Model (Verified)

From `create_conversation_config` (`elevenlabs_mcp/convai.py`), `Agent.ts`, and `agent.asyncapi.yaml`:
- **`conversation_config`**:
  - `agent`: `language` (ISO 639-1), `first_message`, `dynamic_variables.dynamic_variable_placeholders`, `prompt`:
    - `prompt` (system instructions)
    - `llm` (e.g., `gemini-2.5-flash`, `gemini-2.0-flash-001`, `gpt-4o`, `claude-3-5-sonnet`, custom LLM)
    - `temperature` (0.0–1.0), `max_tokens`
    - `tools` / `tool_ids` (Webhook, Client, MCP), `built_in_tools` (System tools)
    - `knowledge_base` (`KnowledgeBaseLocator[]` of `{ type: "file" | "url" | "text", id, name, usage_mode: "auto" | "prompt" }`)
  - `asr`: `quality` (`high` | `low`), `provider`, `user_input_audio_format` (`pcm_16000`, `ulaw_8000`, etc.), `keywords`
  - `tts`: `voice_id`, `model_id` (`eleven_flash_v2`, `eleven_flash_v2_5`, `eleven_turbo_v2`, etc.), `agent_output_audio_format`, `optimize_streaming_latency` (0–4), `stability`, `similarity_boost`, `speed`
  - `turn`: `turn_timeout` (seconds), eagerness / silence controls
  - `conversation`: `max_duration_seconds`, `text_only`, `client_events` allowlist
- **`platform_settings`**:
  - `guardrails`: `version: "1"`, `focus: { isEnabled }`, `promptInjection: { isEnabled }`, `custom.config.configs[]` (`name`, `executionMode: "blocking"`, `model`, `historyMessageCount`, `prompt`, `triggerAction: { type: "end_call" }`)
  - `privacy`: `record_voice`, `retention_days`, `delete_transcript_and_pii`, `delete_audio`
  - `call_limits`: `agent_concurrency_limit`, `daily_limit`
  - `widget`, `evaluation`, `data_collection`, `auth.allowlist`
- **`workflow`** (`Workflow.ts`): Directed graph of nodes (`start`, `converse` / override, `tool`, `subagent`, `transfer`, `end`) connected by conditional edges (`when` LLM condition or deterministic expression, `onSuccess`, `onFailure`, `preventSubagentLoops`).

---

## 2. End-to-End Turn Lifecycle

```
[1] User Speaks
      │ (Mic PCM16 @ 16kHz / WebRTC Opus / Telephony μ-law 8kHz)
      ▼
[2] Audio Capture & Streaming
      │ Client -> Orchestrator: {"user_audio_chunk": "<base64>"}
      ▼
[3] VAD & Speech Recognition (ASR)
      │ Server emits `vad_score`, `tentative_user_transcript`, `user_transcript`
      │ Semantic turn-taking decides whether user finished speaking
      ▼
[4] Input Guardrails & Context Assembly
      │ Check Prompt Injection & Focus Guardrails
      │ Retrieve top-K Knowledge Base chunks (or inject full-context docs)
      │ Substitute `{{dynamic_variables}}` in system prompt & first message
      ▼
[5] LLM Processing (Streaming)
      │ Emits token stream (`agent_chat_response_part`) OR tool call request
      ▼
[6] Tool Execution Loop (if tool invoked)
      ├─► Server Webhook Tool: Orchestrator executes HTTP request with auth headers -> injects result
      ├─► Client Tool: Orchestrator sends `client_tool_call` -> awaits `client_tool_result`
      ├─► MCP Tool: Orchestrator calls MCP server (optional `awaiting_approval` -> `mcp_tool_approval_result`)
      └─► System Tool: `end_call` (closes session), `transfer_to_number` (SIP/telephony handoff), `skip_turn`, `play_dtmf`
      ▼
[7] Output Guardrails
      │ Evaluate custom blocking policies; if triggered -> emit `guardrail_triggered` & abort/end_call
      ▼
[8] Text-to-Speech Streaming
      │ LLM sentence chunks -> TTS stream -> base64 audio chunks (`audio` event + `event_id` + `alignment`)
      ▼
[9] Client Playback & Barge-In Watch
      │ `audioConcatProcessor` queues PCM/μ-law frames -> plays through speaker
      │ If user interrupts mid-response:
      │   Orchestrator aborts LLM+TTS tasks, emits `interruption` (`event_id`)
      │   Client drops stale chunks (`id <= lastInterruptId`), fades out gain & flushes queue
      │   Orchestrator may emit `agent_response_correction` (heard vs. generated text)
      ▼
[10] Post-Call Finalization
       Persist full transcript, tool traces, latency metrics, evaluation criteria & data collection
```

---

## 3. Tool Calling & Approval Architecture (Verified)
- **Client Tool Dispatch (`BaseConversation.ts` lines 386-444)**:
  - Server sends `{ type: "client_tool_call", client_tool_call: { tool_name, tool_call_id, parameters, expects_response } }`.
  - Client executes registered JS/Python callback; serializes objects via `JSON.stringify`; replies with `{ type: "client_tool_result", tool_call_id, result, is_error }`.
  - Unregistered tools immediately send `is_error: true` back to the orchestrator so the LLM never hangs waiting.
- **MCP Tool Approval Ledger (`BaseConversation.ts` lines 448-552)**:
  - Tracks `pending | settled | stale` per `tool_call_id` with an `AbortController` so late human approvals after timeout or session disconnect are discarded safely.

---

## 4. Guardrails & Safety Mechanisms (Verified + Proposed Implementation)
- **Verified ElevenLabs Schema (`examples/agents/nextjs/guardrails/example/app/api/agent/route.ts`)**:
  - `focus`: Keeps agent aligned with its system instructions.
  - `promptInjection`: Detects jailbreak/override attempts.
  - `custom`: Array of natural-language policy evaluators (`executionMode: "blocking"`, `model`, `historyMessageCount`, `prompt`, `triggerAction: { type: "end_call" }`).
- **Our Implementation**:
  - **Input Guardrail Stage**: Fast deterministic regex/heuristic jailbreak detector + optional LLM classifier against configured `focus` and `promptInjection` policies.
  - **Output Guardrail Stage**: Evaluates agent draft response against each enabled custom guardrail rule before streaming TTS audio; emits `guardrail_triggered` event, logs violation in conversation analytics, and executes `triggerAction` (`block_and_refuse` or `end_call`).

---

## 5. Evaluation, Testing & Analytics
- **Simulation Testing (`simulate_conversation` in `elevenlabs_mcp/server.py`)**: Runs a simulated user persona LLM against an agent for `N` turns and scores custom `PromptEvaluationCriteria` (`id`, `name`, `conversation_goal_prompt`, `use_knowledge_base`).
- **Our Implementation**: Include an **Agent Simulator & Evaluation Runner** in the Agents Studio that runs multi-turn text simulations against the configured agent, executes tools/KB/guardrails, and scores pass/fail criteria + records latency & token usage.
