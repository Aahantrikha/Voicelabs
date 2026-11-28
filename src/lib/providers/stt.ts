import {
  getInternalServiceHeaders,
  getInternalServiceSecret,
  getSelfHostedServicesConfig,
} from "../env";
import { logger } from "../logger";
import {
  ProviderConfigurationError,
  ProviderUpstreamError,
} from "./errors";
import type { STTRequest, STTResult, STTWord } from "./types";

async function transcribeWithSelfHostedStt(req: STTRequest): Promise<STTResult> {
  const { sttUrl } = getSelfHostedServicesConfig(req.residency);
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(req.audioBuffer)], {
      type: req.mimeType || "audio/wav",
    }),
    req.fileName || "audio.wav",
  );
  if (req.languageCode) form.append("language_code", req.languageCode);

  let res: Response;
  try {
    res = await fetch(`${sttUrl}/v1/stt`, {
      method: "POST",
      headers: getInternalServiceHeaders(),
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    throw new ProviderConfigurationError(
      `Self-hosted voxforge-stt service unavailable at ${sttUrl}: ${
        err instanceof Error ? err.message : String(err)
      }`,
      "voxforge-stt",
      ["VOXFORGE_STT_URL"],
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new ProviderUpstreamError(
      `voxforge-stt error (${res.status}): ${errText.slice(0, 300)}`,
      "voxforge-stt",
      res.status,
    );
  }

  const data = (await res.json()) as {
    text?: string;
    language_code?: string;
    duration_ms?: number;
    words?: Array<{
      text?: string;
      start?: number;
      end?: number;
      type?: "word" | "spacing" | "audio_event";
      speaker_id?: string;
    }>;
  };

  const words: STTWord[] = (data.words ?? []).map((w) => ({
    text: w.text ?? "",
    start: w.start ?? 0,
    end: w.end ?? 0,
    type: w.type ?? "word",
    speakerId: w.speaker_id,
  }));

  return {
    text: data.text ?? "",
    languageCode: data.language_code ?? req.languageCode ?? "en",
    words,
    provider: "voxforge-stt",
    isDemo: false,
    durationMs: data.duration_ms ?? 1000,
  };
}

function runDemoSTT(req: STTRequest): STTResult {
  const approxDurationSec = Math.max(
    1.2,
    Math.min(30, req.audioBuffer.length / 32000),
  );
  const sampleWords = [
    "[Demo",
    "STT]",
    "Processed",
    req.fileName || "audio-input",
    `(${Math.round(req.audioBuffer.length / 1024)}KB).`,
    "Start",
    "voxforge-stt",
    "for",
    "local",
    "transcription.",
  ];
  const step = approxDurationSec / sampleWords.length;
  const words: STTWord[] = sampleWords.map((w, idx) => ({
    text: w,
    start: Number((idx * step).toFixed(2)),
    end: Number(((idx + 1) * step).toFixed(2)),
    type: "word",
    speakerId: req.diarize ? (idx < 5 ? "speaker_0" : "speaker_1") : undefined,
  }));

  return {
    text: sampleWords.join(" "),
    languageCode: req.languageCode || "en",
    words,
    provider: "demo",
    isDemo: true,
    durationMs: Math.round(approxDurationSec * 1000),
  };
}

export async function transcribeAudio(req: STTRequest): Promise<STTResult> {
  const mode = req.mode ?? "auto";
  const pref = req.preferredProvider ?? "auto";

  if (mode === "demo" || pref === "demo") {
    return runDemoSTT(req);
  }

  if (mode === "live") {
    return transcribeWithSelfHostedStt(req);
  }

  try {
    return await transcribeWithSelfHostedStt(req);
  } catch (error) {
    logger.warn("stt_self_hosted_fallback", {
      error: error instanceof Error ? error.message : String(error),
    });
    return runDemoSTT(req);
  }
}

export function buildVoxForgeSttWsUrl(options: {
  residency?: string;
  languageCode?: string;
}): { url: string; headers: Record<string, string> } {
  const { sttUrl } = getSelfHostedServicesConfig(options.residency);
  const wsBase = sttUrl.replace(/^http/i, "ws");
  const params = new URLSearchParams();
  if (options.languageCode) params.set("language_code", options.languageCode);
  const qs = params.toString();
  return {
    url: `${wsBase}/ws/stt${qs ? `?${qs}` : ""}`,
    headers: { "x-voxforge-service-token": getInternalServiceSecret() },
  };
}
