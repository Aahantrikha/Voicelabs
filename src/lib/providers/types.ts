export type ExecutionMode = "live" | "demo" | "auto";

export interface VoiceSettingsInput {
  stability: number;
  similarity_boost: number;
  style: number;
  speed: number;
  use_speaker_boost: boolean;
}

export interface CharacterAlignment {
  characters: string[];
  characterStartTimesSeconds: number[];
  characterEndTimesSeconds: number[];
}

export interface TTSRequest {
  text: string;
  voiceId: string;
  externalVoiceId?: string | null;
  modelId: string;
  outputFormat: string;
  voiceSettings: VoiceSettingsInput;
  languageCode?: string;
  residency?: string;
  preferredProvider?: "auto" | "voxforge-tts" | "demo";
  mode?: ExecutionMode;
}

export interface TTSResult {
  audioBuffer: Buffer;
  contentType: string;
  extension: string;
  durationMs: number;
  provider: "voxforge-tts" | "demo";
  isDemo: boolean;
  alignment?: CharacterAlignment;
}

export interface STTWord {
  text: string;
  start: number;
  end: number;
  type: "word" | "spacing" | "audio_event";
  speakerId?: string;
}

export interface STTRequest {
  audioBuffer: Buffer;
  fileName: string;
  mimeType: string;
  languageCode?: string;
  diarize?: boolean;
  tagAudioEvents?: boolean;
  residency?: string;
  preferredProvider?: "auto" | "voxforge-stt" | "demo";
  mode?: ExecutionMode;
}

export interface STTResult {
  text: string;
  languageCode: string;
  words: STTWord[];
  provider: "voxforge-stt" | "demo";
  isDemo: boolean;
  durationMs: number;
}

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LLMMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  toolCallId?: string;
  toolCalls?: LLMToolCall[];
}

export interface LLMToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LLMRequest {
  messages: LLMMessage[];
  model: string;
  temperature: number;
  maxTokens: number;
  tools?: LLMToolSpec[];
  providerPreference?: string;
  mode?: ExecutionMode;
  knowledgeContext?: string[];
  dynamicVariables?: Record<string, string>;
  onTokenDelta?: (delta: string) => void;
  abortSignal?: AbortSignal;
}

export interface LLMResult {
  text: string;
  toolCalls: LLMToolCall[];
  provider: "voxforge-llm" | "demo";
  isDemo: boolean;
  tokensUsed: number;
}

export interface ModelCatalogEntry {
  id: string;
  name: string;
  kind: "tts" | "stt" | "llm" | "sts";
  description: string;
  languagesCount: number;
  latencyLabel: string;
  supportsStyle: boolean;
}

export const PLATFORM_MODELS: ModelCatalogEntry[] = [
  {
    id: "kokoro-82m-onnx-fp32",
    name: "Kokoro-82M FP32 (Self-Hosted)",
    kind: "tts",
    description:
      "Local Apache 2.0 / MIT neural TTS (24kHz -> 16kHz streaming) supporting English and Hindi on CPU.",
    languagesCount: 8,
    latencyLabel: "~1.5x–2x RT CPU",
    supportsStyle: false,
  },
  {
    id: "faster-whisper-base",
    name: "Faster-Whisper Base INT8 (Self-Hosted)",
    kind: "stt",
    description:
      "Local CTranslate2 INT8 speech recognition across 99 languages with word timestamps and low CPU latency.",
    languagesCount: 99,
    latencyLabel: "~700ms/turn CPU",
    supportsStyle: false,
  },
  {
    id: "faster-whisper-small",
    name: "Faster-Whisper Small INT8 (Self-Hosted)",
    kind: "stt",
    description:
      "Higher-accuracy MIT-licensed multilingual speech recognition for Hindi & Indian English.",
    languagesCount: 99,
    latencyLabel: "~1.5–4s/turn CPU",
    supportsStyle: false,
  },
  {
    id: "qwen3-1.7b-q4_k_m",
    name: "Qwen3-1.7B Q4_K_M (Self-Hosted Vulkan/CPU)",
    kind: "llm",
    description:
      "Apache 2.0 open-weight conversational reasoning model running locally via llama.cpp with native tool calling & SSE streaming.",
    languagesCount: 100,
    latencyLabel: "~770ms TTFT GPU",
    supportsStyle: false,
  },
  {
    id: "voxforge-sts-local",
    name: "VoxForge Local STS (STT -> TTS)",
    kind: "sts",
    description:
      "Self-hosted Speech-to-Speech voice conversion via voxforge-stt and voxforge-tts speaker vectors.",
    languagesCount: 8,
    latencyLabel: "~2.2s local",
    supportsStyle: false,
  },
];
