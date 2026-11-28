import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import {
  getInternalServiceHeaders,
  getSelfHostedServicesConfig,
} from "@/lib/env";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import {
  ProviderConfigurationError,
  ProviderUpstreamError,
} from "@/lib/providers/errors";
import { checkRateLimit } from "@/lib/security";
import { saveAudioArtifact } from "@/lib/storage";

const ALLOWED_AUDIO_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/flac",
]);

export async function POST(req: Request) {
  const ctx = await resolveAuthContext(req);
  const rl = checkRateLimit(`clone:${ctx.workspaceId}`, 10, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Invalid multipart form data" }, { status: 400 });
  }

  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const language = String(formData.get("language") ?? "en").trim();
  const accent = String(formData.get("accent") ?? "Custom").trim();
  const consentConfirmed = formData.get("consentConfirmed") === "true";
  const consentStatement = String(formData.get("consentStatement") ?? "").trim();
  const gender = String(formData.get("gender") ?? "female").trim();
  const mode = String(formData.get("mode") ?? "auto").trim();
  const sample = formData.get("sample");

  if (!name || name.length < 2) {
    return NextResponse.json(
      { error: "Voice name must be at least 2 characters" },
      { status: 400 },
    );
  }

  if (!consentConfirmed || consentStatement.length < 10) {
    return NextResponse.json(
      {
        error:
          "Explicit speaker authorization and consent confirmation are required before cloning any voice.",
      },
      { status: 403 },
    );
  }

  if (!(sample instanceof File) || sample.size === 0) {
    return NextResponse.json(
      { error: "A valid non-empty audio sample file is required" },
      { status: 400 },
    );
  }

  if (sample.size > 20 * 1024 * 1024) {
    return NextResponse.json(
      { error: "Sample audio file must be <= 20 MB" },
      { status: 400 },
    );
  }

  if (sample.type && !ALLOWED_AUDIO_TYPES.has(sample.type) && !sample.type.startsWith("audio/")) {
    return NextResponse.json(
      { error: `Unsupported sample MIME type: ${sample.type}` },
      { status: 400 },
    );
  }

  const buf = Buffer.from(await sample.arrayBuffer());
  const ext = sample.name.split(".").pop() || "wav";
  const saved = await saveAudioArtifact("voices", ext, buf);

  let externalVoiceId: string | null = null;
  let provider: "voxforge-voice" | "demo" = "demo";

  if (mode !== "demo") {
    try {
      const cfg = getSelfHostedServicesConfig(ctx.residency);
      const apiForm = new FormData();
      apiForm.append("name", name);
      apiForm.append("consent_verified", "true");
      apiForm.append("consent_statement", consentStatement);
      apiForm.append("language", language);
      apiForm.append("accent", accent);
      apiForm.append("gender", gender);
      apiForm.append(
        "sample",
        new Blob([new Uint8Array(buf)], { type: sample.type || "audio/wav" }),
        sample.name,
      );
      const res = await fetch(`${cfg.voiceUrl}/v1/voices/clone`, {
        method: "POST",
        headers: getInternalServiceHeaders(),
        body: apiForm,
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const created = (await res.json()) as { voice?: { id?: string } };
        if (created.voice?.id) {
          externalVoiceId = created.voice.id;
          provider = "voxforge-voice";
        }
      } else if (mode === "live") {
        const errBody = await res.text().catch(() => "");
        return NextResponse.json(
          {
            error: `Voice cloning QA/profiling rejected sample (${res.status}): ${errBody}`,
          },
          { status: res.status >= 400 && res.status < 500 ? res.status : 502 },
        );
      }
    } catch (err) {
      if (mode === "live") {
        return handleRouteError(
          err instanceof ProviderUpstreamError
            ? err
            : new ProviderConfigurationError(
                "Self-hosted voxforge-voice service is offline. Start via npm run services:start.",
                "voxforge-voice",
                ["VOXFORGE_VOICE_URL"],
              ),
          "Voice cloning failed",
        );
      }
    }
  }

  const voice = await prisma.voice.create({
    data: {
      workspaceId: ctx.workspaceId,
      externalVoiceId,
      name,
      description:
        description ||
        `Cloned voice profile (${provider === "voxforge-voice" ? "VoxForge Self-Hosted Acoustic Profile" : "Demo Mode"})`,
      category: "cloned",
      provider,
      gender,
      accent,
      language,
      useCase: "cloned",
      sampleFilePath: saved.relativePath,
      consentVerified: true,
      consentStatement,
      consentRecordedAt: new Date(),
    },
  });

  return NextResponse.json(
    {
      voice,
      isDemo: provider === "demo",
    },
    { status: 201 },
  );
}
