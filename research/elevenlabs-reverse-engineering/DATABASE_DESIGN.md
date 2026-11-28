# Database Design (Prisma / SQLite → PostgreSQL-Ready)

**Research Date:** 2026-11-26  
**Scope:** Data layer modeling ElevenLabs' publicly observable entities (`users`, `organizations`, `workspaces`, `api_keys`, `voices`, `audio_generations`, `transcriptions`, `agents`, `knowledge_bases`, `tools`, `conversations`, `transcripts`, `telephony`, `usage_records`) adapted for local SQLite via Prisma ORM (and clean migration to PostgreSQL).

---

## 1. Entity-Relationship Overview

```
User ──< WorkspaceMember >── Workspace ──< ApiKey
                                │
        ┌───────────────────────┼───────────────────────┬───────────────────────┐
        ▼                       ▼                       ▼                       ▼
     Voice              AudioGeneration            Agent                  PhoneNumber
  (Library/IVC)         (TTS/SFX/STS/Dub)      (Config/Guardrails)    (Twilio/SIP/Exotel/Plivo)
                                │                       │
                                │             ┌─────────┼─────────┬─────────────┐
                                │             ▼         ▼         ▼             ▼
                                │        AgentTool  KnowledgeDoc Conversation  AgentEvalRun
                                │                     (Chunks)      │
                                │                                   ▼
                                │                           ConversationTurn
                                └─────────────────────────> UsageRecord
```

---

## 2. Core Entities & Field Contracts

### 2.1 Multi-Tenancy, Auth & Secrets
- **`User`**: `id`, `email` (unique), `name`, `passwordHash`, `createdAt`, `updatedAt`.
- **`Workspace`**: `id`, `name`, `slug` (unique), `residency` (`global` | `us` | `eu-residency` | `in-residency` | `sg-residency`), `planTier` (`free` | `starter` | `creator` | `enterprise`), `zeroRetentionMode` (boolean), `monthlyCharLimit`, `monthlyMinuteLimit`, `createdAt`.
- **`WorkspaceMember`**: `id`, `workspaceId`, `userId`, `role` (`owner` | `admin` | `developer` | `viewer`).
- **`Session`**: `id`, `userId`, `workspaceId`, `tokenHash`, `expiresAt`.
- **`ApiKey`**: `id`, `workspaceId`, `name`, `keyPrefix` (e.g. `sk_el_a1b2`), `keyHash` (SHA-256), `scopesJson`, `lastUsedAt`, `revokedAt`, `createdAt`.

### 2.2 Voices & Creative Audio
- **`Voice`**: `id`, `workspaceId` (nullable for system/shared library voices), `externalVoiceId` (ElevenLabs voice ID if synced), `name`, `description`, `category` (`premade` | `library` | `cloned` | `designed`), `provider` (`elevenlabs` | `openai` | `demo`), `gender`, `age`, `accent`, `language`, `useCase`, `previewAudioUrl`, `sampleFilePath`, `consentVerified` (boolean), `consentStatement`, `consentRecordedAt`, `settingsJson` (`stability`, `similarity_boost`, `style`, `speed`, `use_speaker_boost`), `createdAt`.
- **`AudioGeneration`**: `id`, `workspaceId`, `voiceId`, `kind` (`tts` | `sfx` | `voice_changer` | `voice_isolator` | `dubbing`), `modelId`, `provider` (`elevenlabs` | `openai` | `demo`), `isDemo` (boolean), `inputText`, `sourceAudioPath`, `outputAudioPath`, `outputFormat`, `durationMs`, `characterCount`, `settingsJson`, `alignmentJson` (character/word timestamps), `status` (`completed` | `failed`), `errorMessage`, `createdAt`.
- **`Transcription`**: `id`, `workspaceId`, `modelId` (`scribe_v2` | `whisper-1` | `demo-stt`), `provider`, `isDemo`, `languageCode`, `diarize`, `sourceFileName`, `durationMs`, `fullText`, `wordsJson` (word timestamps + speaker IDs), `entitiesJson`, `createdAt`.

### 2.3 Conversational AI (ElevenAgents)
- **`Agent`**: `id`, `workspaceId`, `name`, `description`, `language` (default `"en"`), `firstMessage`, `systemPrompt`, `llmProvider`, `llmModel`, `temperature`, `maxTokens`, `ttsProvider`, `ttsModelId`, `voiceId`, `asrProvider`, `asrQuality`, `turnTimeoutSecs`, `maxDurationSecs`, `interruptionEnabled` (boolean), `dynamicVariablesJson`, `guardrailsJson` (`focus`, `promptInjection`, `custom[]`), `workflowJson`, `privacyJson` (`recordVoice`, `retentionDays`, `zeroRetention`), `externalAgentId`, `version`, `createdAt`, `updatedAt`.
- **`ToolDefinition`**: `id`, `workspaceId`, `name`, `description`, `type` (`webhook` | `client` | `system`), `method` (`GET` | `POST`), `url`, `headersJson` (server-only, never exposed unredacted), `parametersSchemaJson`, `systemAction` (`end_call` | `transfer_to_number` | `update_state`), `timeoutMs`, `createdAt`.
- **`AgentToolLink`**: `id`, `agentId`, `toolId`, `enabled`.
- **`KnowledgeDocument`**: `id`, `workspaceId`, `name`, `sourceType` (`text` | `file` | `url`), `sourceRef`, `contentText`, `usageMode` (`rag` | `full_context`), `charCount`, `createdAt`.
- **`KnowledgeChunk`**: `id`, `documentId`, `chunkIndex`, `content`, `keywordsJson`, `tokenEstimate`.
- **`AgentKnowledgeLink`**: `id`, `agentId`, `documentId`.

### 2.4 Conversations, Transcripts & Evaluation
- **`Conversation`**: `id`, `workspaceId`, `agentId`, `userId`, `channel` (`web_ws` | `web_webrtc` | `text_sim` | `telephony`), `status` (`active` | `ended` | `failed` | `guardrail_terminated` | `transferred`), `providerMode` (`live` | `demo`), `durationSecs`, `avgLatencyMs`, `interruptionCount`, `guardrailTriggered`, `evaluationSummary`, `callSuccessful` (boolean/null), `dynamicVariablesJson`, `startedAt`, `endedAt`.
- **`ConversationTurn`**: `id`, `conversationId`, `turnIndex`, `role` (`user` | `agent` | `tool` | `system`), `content`, `interrupted` (boolean), `toolName`, `toolCallId`, `toolPayloadJson`, `toolResultJson`, `latencyMs`, `timestamp`.
- **`AgentEvaluationRun`**: `id`, `agentId`, `scenarioName`, `simulatedUserPrompt`, `criteriaJson`, `passed` (boolean), `score`, `transcriptJson`, `rationale`, `createdAt`.

### 2.5 Telephony & Usage Metering
- **`PhoneNumber`**: `id`, `workspaceId`, `phoneNumber` (E.164), `label`, `provider` (`twilio` | `sip_trunk` | `exotel` | `ozonetel` | `plivo`), `residency` (`in-residency` | `global` | `us` | `eu-residency`), `sipConfigJson` (origination/termination URIs, auth mode, Exotel SID/region), `assignedAgentId`, `status`, `createdAt`.
- **`CallLog`**: `id`, `workspaceId`, `phoneNumberId`, `agentId`, `conversationId`, `direction` (`inbound` | `outbound`), `fromNumber`, `toNumber`, `provider`, `status` (`initiated` | `ringing` | `in_progress` | `transferred` | `completed` | `failed`), `transferTarget`, `durationSecs`, `recordingPath`, `createdAt`.
- **`UsageRecord`**: `id`, `workspaceId`, `category` (`tts_chars` | `stt_seconds` | `agent_minutes` | `llm_tokens` | `audio_lab_ops`), `units`, `provider`, `isDemo`, `resourceId`, `createdAt`.

---

## 3. Confidence Notes
- Field groupings mirror verified ElevenLabs SDK types (`ConversationalConfig`, `AgentPlatformSettingsRequestModel`, `VoiceSettings`, `AudioFormat`, `PhoneNumber`, `KnowledgeBaseLocator`, `ClientToolCallData`) (`Verified`).
- Internal ElevenLabs table layouts & sharding keys are `Unknown`; this schema is our clean relational implementation.
