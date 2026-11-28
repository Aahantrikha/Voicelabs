import {
  getInternalServiceHeaders,
  getSelfHostedServicesConfig,
} from "../env";
import { logger } from "../logger";
import { encodePcm16ToWav, synthesizeDemoSpeechPcm } from "../storage";
import {
  ProviderConfigurationError,
  ProviderUpstreamError,
} from "./errors";
import type { CharacterAlignment, TTSRequest, TTSResult } from "./types";

function buildDemoAlignment(
  text: string,
  durationMs: number,
): CharacterAlignment {
  const chars = Array.from(text);
  const totalSec = durationMs / 1000;
  const step = chars.length > 0 ? totalSec / chars.length : 0.05;
  const characterStartTimesSeconds: number[] = [];
  const characterEndTimesSeconds: number[] = [];

  for (let i = 0; i < chars.length; i++) {
    characterStartTimesSeconds.push(Number((i * step).toFixed(4)));
    characterEndTimesSeconds.push(Number(((i + 1) * step).toFixed(4)));
  }

  return {
    characters: chars,
    characterStartTimesSeconds,
    characterEndTimesSeconds,
  };
}

function estimateBaseFreq(voiceId: string): number {
  const lower = voiceId.toLowerCase();
  if (lower.includes("raju") || lower.includes("george") || lower.includes("arjun"))
    return 118;
  if (lower.includes("anika") || lower.includes("maya") || lower.includes("kavya"))
    return 198;
  return 160;
}

async function generateWithSelfHostedTts(req: TTSRequest): Promise<TTSResult> {
  const { ttsUrl } = getSelfHostedServicesConfig(req.residency);
  const wantRawPcm = req.outputFormat.startsWith("pcm_");
  let res: Response;
  try {
    res = await fetch(`${ttsUrl}/v1/tts`, {
      method: "POST",
      headers: {
        ...getInternalServiceHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: req.text,
        voice_id: req.voiceId || "voice_anika_in",
        language_code: req.languageCode,
        speed: req.voiceSettings.speed,
        output_format: wantRawPcm ? "pcm_16000" : "wav",
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ProviderConfigurationError(
      `Self-hosted voxforge-tts service unavailable at ${ttsUrl}: ${
        err instanceof Error ? err.message : String(err)
      }`,
      "voxforge-tts",
      ["VOXFORGE_TTS_URL"],
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new ProviderUpstreamError(
      `voxforge-tts error (${res.status}): ${errText.slice(0, 300)}`,
      "voxforge-tts",
      res.status,
    );
  }

  const rawBuf = Buffer.from(await res.arrayBuffer());
  const durationMs =
    Number(res.headers.get("x-duration-ms")) ||
    Math.max(800, req.text.split(/\s+/).length * 360);

  if (wantRawPcm) {
    const evenBytes = rawBuf.byteLength - (rawBuf.byteLength % 2);
    const pcm16 = new Int16Array(
      rawBuf.buffer,
      rawBuf.byteOffset,
      evenBytes / 2,
    );
    return {
      audioBuffer: encodePcm16ToWav(pcm16, 16000),
      contentType: "audio/wav",
      extension: "wav",
      durationMs,
      provider: "voxforge-tts",
      isDemo: false,
      alignment: buildDemoAlignment(req.text, durationMs),
    };
  }

  return {
    audioBuffer: rawBuf,
    contentType: "audio/wav",
    extension: "wav",
    durationMs,
    provider: "voxforge-tts",
    isDemo: false,
    alignment: buildDemoAlignment(req.text, durationMs),
  };
}

export async function synthesizeSpeech(req: TTSRequest): Promise<TTSResult> {
  const mode = req.mode ?? "auto";
  const pref = req.preferredProvider ?? "auto";

  if (mode === "demo" || pref === "demo") {
    const { pcm, durationMs, sampleRate } = synthesizeDemoSpeechPcm(req.text, {
      baseFreqHz: estimateBaseFreq(req.voiceId),
      speed: req.voiceSettings.speed,
      stability: req.voiceSettings.stability,
    });
    return {
      audioBuffer: encodePcm16ToWav(pcm, sampleRate),
      contentType: "audio/wav",
      extension: "wav",
      durationMs,
      provider: "demo",
      isDemo: true,
      alignment: buildDemoAlignment(req.text, durationMs),
    };
  }

  if (mode === "live") {
    return generateWithSelfHostedTts(req);
  }

  try {
    return await generateWithSelfHostedTts(req);
  } catch (error) {
    logger.warn("tts_self_hosted_fallback", {
      error: error instanceof Error ? error.message : String(error),
    });
    const { pcm, durationMs, sampleRate } = synthesizeDemoSpeechPcm(req.text, {
      baseFreqHz: estimateBaseFreq(req.voiceId),
      speed: req.voiceSettings.speed,
      stability: req.voiceSettings.stability,
    });
    return {
      audioBuffer: encodePcm16ToWav(pcm, sampleRate),
      contentType: "audio/wav",
      extension: "wav",
      durationMs,
      provider: "demo",
      isDemo: true,
      alignment: buildDemoAlignment(req.text, durationMs),
    };
  }
}

/**
 * Streams raw 16kHz PCM16 chunks from self-hosted `voxforge-tts` (`/v1/tts/stream`).
 */
export async function* streamSpeechPcm16(
  req: TTSRequest,
  signal?: AbortSignal,
): AsyncGenerator<{
  pcmChunk: Buffer;
  provider: "voxforge-tts" | "demo";
  isDemo: boolean;
}> {
  const mode = req.mode ?? "auto";
  const pref = req.preferredProvider ?? "auto";

  if (mode === "demo" || pref === "demo") {
    const { pcm } = synthesizeDemoSpeechPcm(req.text, {
      baseFreqHz: estimateBaseFreq(req.voiceId),
      speed: req.voiceSettings.speed,
      stability: req.voiceSettings.stability,
    });
    const raw = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    for (let offset = 0; offset < raw.length; offset += 8000) {
      if (signal?.aborted) return;
      yield {
        pcmChunk: raw.subarray(offset, offset + 8000),
        provider: "demo",
        isDemo: true,
      };
    }
    return;
  }

  const { ttsUrl } = getSelfHostedServicesConfig(req.residency);
  let res: Response;
  try {
    res = await fetch(`${ttsUrl}/v1/tts/stream`, {
      method: "POST",
      headers: {
        ...getInternalServiceHeaders(),
        "Content-Type": "application/json",
      },
      signal,
      body: JSON.stringify({
        text: req.text,
        voice_id: req.voiceId || "voice_anika_in",
        language_code: req.languageCode,
        speed: req.voiceSettings.speed,
        output_format: "pcm_16000",
      }),
    });
  } catch (err) {
    if (mode === "live") {
      throw new ProviderConfigurationError(
        `Self-hosted voxforge-tts service unavailable at ${ttsUrl}: ${
          err instanceof Error ? err.message : String(err)
        }`,
        "voxforge-tts",
        ["VOXFORGE_TTS_URL"],
      );
    }
    yield* streamSpeechPcm16({ ...req, mode: "demo" }, signal);
    return;
  }

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => "");
    if (mode === "live") {
      throw new ProviderUpstreamError(
        `voxforge-tts stream failed (${res.status}): ${errText.slice(0, 300)}`,
        "voxforge-tts",
        res.status,
      );
    }
    logger.warn("tts_stream_self_hosted_fallback", { status: res.status });
    yield* streamSpeechPcm16({ ...req, mode: "demo" }, signal);
    return;
  }

  const reader = res.body.getReader();
  let carryover: Buffer | null = null;
  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const combined: Buffer = carryover
        ? Buffer.concat([carryover, Buffer.from(value)])
        : Buffer.from(value);

      const usableLen = combined.length - (combined.length % 2);
      carryover =
        combined.length > usableLen ? combined.subarray(usableLen) : null;

      if (usableLen > 0) {
        yield {
          pcmChunk: combined.subarray(0, usableLen),
          provider: "voxforge-tts",
          isDemo: false,
        };
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
