import { logger } from "./logger";

export type DataSovereigntyRegion =
  | "local"
  | "in-residency"
  | "global"
  | "us"
  | "eu-residency"
  | "sg-residency";

export interface SelfHostedServicesConfig {
  sttUrl: string;
  ttsUrl: string;
  llmUrl: string;
  voiceUrl: string;
  offlineMode: boolean;
  residency: DataSovereigntyRegion;
}

export function getSelfHostedServicesConfig(
  residency?: string,
): SelfHostedServicesConfig {
  return {
    sttUrl: (process.env.VOXFORGE_STT_URL || "http://127.0.0.1:8101").replace(/\/+$/, ""),
    ttsUrl: (process.env.VOXFORGE_TTS_URL || "http://127.0.0.1:8102").replace(/\/+$/, ""),
    llmUrl: (process.env.VOXFORGE_LLM_URL || "http://127.0.0.1:8103").replace(/\/+$/, ""),
    voiceUrl: (process.env.VOXFORGE_VOICE_URL || "http://127.0.0.1:8104").replace(/\/+$/, ""),
    offlineMode:
      process.env.VOXFORGE_OFFLINE === "1" ||
      process.env.HF_HUB_OFFLINE === "1",
    residency: (residency ||
      process.env.VOXFORGE_RESIDENCY ||
      "local") as DataSovereigntyRegion,
  };
}

export function getInternalServiceSecret(): string {
  const explicit = process.env.VOXFORGE_INTERNAL_SECRET?.trim();
  if (explicit) return explicit;
  const sessionSecret = process.env.SESSION_SECRET?.trim();
  if (sessionSecret) return `vf_int_${sessionSecret.slice(0, 24)}`;
  return "vf_local_internal_dev_secret_change_in_prod";
}

export function getInternalServiceHeaders(): Record<string, string> {
  return {
    "x-voxforge-service-token": getInternalServiceSecret(),
  };
}

async function probeServiceHealth(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const res = await fetch(`${url}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return Boolean(data.ok);
  } catch (err) {
    logger.debug("self_hosted_health_probe_unreachable", {
      url,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export interface SelfHostedAvailability {
  stt: boolean;
  tts: boolean;
  llm: boolean;
  voice: boolean;
  allReady: boolean;
  offlineMode: boolean;
  residency: DataSovereigntyRegion;
}

export async function getSelfHostedServiceAvailability(
  residency?: string,
): Promise<SelfHostedAvailability> {
  const cfg = getSelfHostedServicesConfig(residency);
  const [stt, tts, llm, voice] = await Promise.all([
    probeServiceHealth(cfg.sttUrl),
    probeServiceHealth(cfg.ttsUrl),
    probeServiceHealth(cfg.llmUrl),
    probeServiceHealth(cfg.voiceUrl),
  ]);
  return {
    stt,
    tts,
    llm,
    voice,
    allReady: stt && tts && llm && voice,
    offlineMode: cfg.offlineMode,
    residency: cfg.residency,
  };
}
