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

interface SelfHostedCatalogVoice {
  id: string;
  name: string;
  category?: string;
  description?: string | null;
  gender?: string | null;
  accent?: string | null;
  language?: string | null;
  use_case?: string | null;
  kokoro_voice?: string | null;
}

export async function GET(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const url = new URL(req.url);
    const search = url.searchParams.get("search")?.trim().toLowerCase() || "";
    const category = url.searchParams.get("category")?.trim() || "";
    const language = url.searchParams.get("language")?.trim() || "";
    const accent = url.searchParams.get("accent")?.trim() || "";
    const mode = url.searchParams.get("mode")?.trim() || "auto";

    const cfg = getSelfHostedServicesConfig(ctx.residency);
    let liveCatalogSynced = false;

    if (mode !== "demo") {
      const res = await fetch(`${cfg.voiceUrl}/v1/voices`, {
        headers: getInternalServiceHeaders(),
        signal: AbortSignal.timeout(4000),
      }).catch((err) => {
        if (mode === "live") {
          throw new ProviderConfigurationError(
            `Live voice catalog requires self-hosted voxforge-voice service at ${cfg.voiceUrl} (${err instanceof Error ? err.message : String(err)}).`,
            "voxforge-voice",
            ["VOXFORGE_VOICE_URL"],
          );
        }
        return null;
      });

      if (res && !res.ok && mode === "live") {
        throw new ProviderUpstreamError(
          `voxforge-voice /v1/voices failed (${res.status})`,
          "voxforge-voice",
          res.status,
        );
      }

      if (res && res.ok) {
        const data = (await res.json()) as { voices?: SelfHostedCatalogVoice[] };
        liveCatalogSynced = true;
        for (const rv of data.voices ?? []) {
          const syncedId = rv.id.startsWith("voice_")
            ? rv.id
            : `vf_${ctx.workspaceId}_${rv.id}`;
          await prisma.voice.upsert({
            where: { id: syncedId },
            update: {
              name: rv.name,
              description: rv.description ?? undefined,
              category: rv.category || "premade",
              gender: rv.gender ?? undefined,
              accent: rv.accent ?? undefined,
              language: rv.language || "en",
              useCase: rv.use_case ?? undefined,
              provider: "voxforge-tts",
              externalVoiceId: rv.kokoro_voice || rv.id,
            },
            create: {
              id: syncedId,
              workspaceId: ctx.workspaceId,
              externalVoiceId: rv.kokoro_voice || rv.id,
              name: rv.name,
              description: rv.description ?? "Self-hosted VoxForge catalog voice",
              category: rv.category || "premade",
              provider: "voxforge-tts",
              gender: rv.gender ?? null,
              accent: rv.accent ?? null,
              language: rv.language || "en",
              useCase: rv.use_case ?? null,
              consentVerified: true,
            },
          });
        }
      }
    }

    const voices = await prisma.voice.findMany({
      where: {
        OR: [{ workspaceId: null }, { workspaceId: ctx.workspaceId }],
        ...(category ? { category } : {}),
        ...(language ? { language: { contains: language } } : {}),
        ...(accent ? { accent: { contains: accent } } : {}),
        ...(mode === "live" ? { provider: { not: "demo" } } : {}),
      },
      orderBy: [{ createdAt: "desc" }],
    });

    const filtered = search
      ? voices.filter((v) =>
          `${v.name} ${v.description ?? ""} ${v.accent ?? ""} ${v.language} ${v.useCase ?? ""}`
            .toLowerCase()
            .includes(search),
        )
      : voices;

    return NextResponse.json({
      voices: filtered,
      liveCatalogSynced,
    });
  } catch (err) {
    return handleRouteError(err, "Failed to load voices");
  }
}
