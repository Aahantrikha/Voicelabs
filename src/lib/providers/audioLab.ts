import {
  encodePcm16ToWav,
  synthesizeDemoSfxWav,
  synthesizeDemoSpeechPcm,
} from "../storage";
import { ProviderConfigurationError } from "./errors";
import { generateAgentTurn } from "./llm";
import { transcribeAudio } from "./stt";
import { synthesizeSpeech } from "./tts";
import type { ExecutionMode } from "./types";

export interface AudioLabResult {
  audioBuffer: Buffer;
  contentType: string;
  extension: string;
  durationMs: number;
  provider: "voxforge-local" | "demo";
  isDemo: boolean;
  notes?: string;
}

export async function generateSoundEffect(params: {
  prompt: string;
  durationSeconds: number;
  loop?: boolean;
  residency?: string;
  mode?: ExecutionMode;
}): Promise<AudioLabResult> {
  const mode = params.mode ?? "auto";
  if (mode === "live") {
    throw new ProviderConfigurationError(
      "Neural Text-to-SFX model is not hosted locally yet (switch to Demo Mode for procedural Web Audio/WAV synthesis).",
      "voxforge-local",
      [],
    );
  }

  const { wav, durationMs } = synthesizeDemoSfxWav(
    params.prompt,
    params.durationSeconds,
  );
  return {
    audioBuffer: wav,
    contentType: "audio/wav",
    extension: "wav",
    durationMs,
    provider: "demo",
    isDemo: true,
    notes: "Synthesized locally in Demo Mode via DSP acoustic generator.",
  };
}

export async function convertVoiceChanger(params: {
  audioBuffer: Buffer;
  fileName: string;
  mimeType: string;
  voiceId: string;
  externalVoiceId?: string | null;
  residency?: string;
  mode?: ExecutionMode;
}): Promise<AudioLabResult> {
  const mode = params.mode ?? "auto";
  if (mode !== "demo") {
    // Self-hosted Speech-to-Speech via voxforge-stt -> voxforge-tts neural pipeline
    const stt = await transcribeAudio({
      audioBuffer: params.audioBuffer,
      fileName: params.fileName,
      mimeType: params.mimeType,
      residency: params.residency,
      mode,
    });
    if (!stt.isDemo && stt.text.trim()) {
      const tts = await synthesizeSpeech({
        text: stt.text,
        voiceId: params.voiceId,
        modelId: "kokoro-82m-onnx-fp32",
        outputFormat: "wav",
        languageCode: stt.languageCode,
        voiceSettings: {
          stability: 0.5,
          similarity_boost: 0.75,
          style: 0,
          speed: 1.0,
          use_speaker_boost: true,
        },
        residency: params.residency,
        mode,
      });
      if (!tts.isDemo) {
        return {
          audioBuffer: tts.audioBuffer,
          contentType: tts.contentType,
          extension: tts.extension,
          durationMs: tts.durationMs,
          provider: "voxforge-local",
          isDemo: false,
          notes: `Converted via self-hosted STT+TTS (${tts.provider})`,
        };
      }
    } else if (mode === "live") {
      throw new ProviderConfigurationError(
        "No recognizable speech detected by voxforge-stt for local voice conversion.",
        "voxforge-stt",
        [],
      );
    }
  }

  const { pcm, durationMs, sampleRate } = synthesizeDemoSpeechPcm(
    `Voice changer demo output for ${params.fileName}`,
    { baseFreqHz: 145 },
  );
  return {
    audioBuffer: encodePcm16ToWav(pcm, sampleRate),
    contentType: "audio/wav",
    extension: "wav",
    durationMs,
    provider: "demo",
    isDemo: true,
    notes: "Demo Mode preview audio.",
  };
}

export async function isolateVoiceAudio(params: {
  audioBuffer: Buffer;
  fileName: string;
  mimeType: string;
  residency?: string;
  mode?: ExecutionMode;
}): Promise<AudioLabResult> {
  const mode = params.mode ?? "auto";
  // Local WAV DSP high-pass (85Hz) + soft noise gate when valid PCM16 RIFF WAV
  if (
    params.audioBuffer.length > 44 &&
    params.audioBuffer.toString("ascii", 0, 4) === "RIFF" &&
    mode !== "demo"
  ) {
    const pcmBytes = params.audioBuffer.subarray(44);
    const sampleCount = Math.floor(pcmBytes.length / 2);
    const input = new Int16Array(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount);
    const cleaned = new Int16Array(sampleCount);
    let prevX = 0;
    let prevY = 0;
    const alpha = 0.96;
    for (let i = 0; i < sampleCount; i++) {
      const x = input[i] / 32768;
      const y = alpha * (prevY + x - prevX);
      prevX = x;
      prevY = y;
      // Soft noise gate under -38dB
      const gated = Math.abs(y) < 0.012 ? y * 0.15 : y;
      cleaned[i] = Math.max(-32767, Math.min(32767, Math.round(gated * 32767)));
    }
    const sr = params.audioBuffer.readUInt32LE(24) || 16000;
    return {
      audioBuffer: encodePcm16ToWav(cleaned, sr),
      contentType: "audio/wav",
      extension: "wav",
      durationMs: Math.round((sampleCount / sr) * 1000),
      provider: "voxforge-local",
      isDemo: false,
      notes: "Processed locally using high-pass 85Hz filter and noise gate DSP.",
    };
  }

  if (mode === "live") {
    throw new ProviderConfigurationError(
      "Local Voice Isolator DSP currently requires uncompressed PCM WAV audio.",
      "voxforge-local",
      [],
    );
  }

  const { pcm, durationMs, sampleRate } = synthesizeDemoSpeechPcm(
    `Isolated clean vocal preview for ${params.fileName}`,
    { baseFreqHz: 180, stability: 0.85 },
  );
  return {
    audioBuffer: encodePcm16ToWav(pcm, sampleRate),
    contentType: "audio/wav",
    extension: "wav",
    durationMs,
    provider: "demo",
    isDemo: true,
    notes: "Demo Mode preview audio.",
  };
}

export async function dubAudioOrVideo(params: {
  audioBuffer: Buffer;
  fileName: string;
  mimeType: string;
  sourceLang: string;
  targetLang: string;
  residency?: string;
  mode?: ExecutionMode;
}): Promise<AudioLabResult & { projectId?: string; translatedPreviewText: string }> {
  const mode = params.mode ?? "auto";
  if (mode !== "demo") {
    // Full local 3-stage pipeline: voxforge-stt -> voxforge-llm translation -> voxforge-tts
    const stt = await transcribeAudio({
      audioBuffer: params.audioBuffer,
      fileName: params.fileName,
      mimeType: params.mimeType,
      languageCode:
        params.sourceLang && params.sourceLang !== "auto"
          ? params.sourceLang
          : undefined,
      residency: params.residency,
      mode,
    });
    if (!stt.isDemo && stt.text.trim()) {
      const llm = await generateAgentTurn({
        model: "qwen3-1.7b-q4_k_m",
        temperature: 0.2,
        maxTokens: 256,
        mode,
        messages: [
          {
            role: "system",
            content: `Translate the user's spoken transcript naturally into ISO language "${params.targetLang}". Output only the translated text.`,
          },
          { role: "user", content: stt.text },
        ],
      });
      if (!llm.isDemo && llm.text.trim()) {
        const tts = await synthesizeSpeech({
          text: llm.text.trim(),
          voiceId: params.targetLang.startsWith("hi")
            ? "voice_kavya_in"
            : "voice_anika_in",
          modelId: "kokoro-82m-onnx-fp32",
          outputFormat: "wav",
          languageCode: params.targetLang,
          voiceSettings: {
            stability: 0.5,
            similarity_boost: 0.75,
            style: 0,
            speed: 1.0,
            use_speaker_boost: true,
          },
          residency: params.residency,
          mode,
        });
        if (!tts.isDemo) {
          return {
            audioBuffer: tts.audioBuffer,
            contentType: tts.contentType,
            extension: tts.extension,
            durationMs: tts.durationMs,
            provider: "voxforge-local",
            isDemo: false,
            projectId: `dub_local_${Date.now().toString(36)}`,
            translatedPreviewText: llm.text.trim(),
            notes: `Dubbed via local pipeline: voxforge-stt -> Qwen3-1.7B -> Kokoro TTS`,
          };
        }
      }
    } else if (mode === "live") {
      throw new ProviderConfigurationError(
        "No recognizable speech found for local dubbing pipeline.",
        "voxforge-stt",
        [],
      );
    }
  }

  const demoText = `Demo dubbed output in target language ${params.targetLang} from ${params.fileName}`;
  const { pcm, durationMs, sampleRate } = synthesizeDemoSpeechPcm(demoText, {
    baseFreqHz: 170,
  });
  return {
    audioBuffer: encodePcm16ToWav(pcm, sampleRate),
    contentType: "audio/wav",
    extension: "wav",
    durationMs,
    provider: "demo",
    isDemo: true,
    translatedPreviewText: demoText,
    notes: "Demo Mode preview audio.",
  };
}
