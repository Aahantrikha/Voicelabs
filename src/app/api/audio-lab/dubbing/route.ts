import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { dubAudioOrVideo } from "@/lib/providers/audioLab";
import type { ExecutionMode } from "@/lib/providers/types";
import { checkRateLimit } from "@/lib/security";
import { saveAudioArtifact } from "@/lib/storage";
import { recordUsage } from "@/lib/usage";

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`dubbing:${ctx.workspaceId}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json({ error: "Invalid form data" }, { status: 400 });
    }

    const audio = formData.get("audio");
    const sourceLang = String(formData.get("sourceLang") ?? "auto").trim();
    const targetLang = String(formData.get("targetLang") ?? "").trim();
    const rawMode = String(formData.get("mode") ?? "auto");
    const mode: ExecutionMode =
      rawMode === "live" || rawMode === "demo" ? rawMode : "auto";

    if (!(audio instanceof File) || audio.size === 0) {
      return NextResponse.json({ error: "Audio/video file is required" }, { status: 400 });
    }
    if (audio.size > 25 * 1024 * 1024) {
      return NextResponse.json(
        { error: "File exceeds 25 MB upload limit" },
        { status: 400 },
      );
    }
    if (!targetLang) {
      return NextResponse.json({ error: "targetLang is required" }, { status: 400 });
    }

    const result = await dubAudioOrVideo({
      audioBuffer: Buffer.from(await audio.arrayBuffer()),
      fileName: audio.name,
      mimeType: audio.type || "audio/wav",
      sourceLang,
      targetLang,
      residency: ctx.residency,
      mode,
    });

    const saved = await saveAudioArtifact(
      "dubbing",
      result.extension,
      result.audioBuffer,
    );
    const record = await prisma.audioGeneration.create({
      data: {
        workspaceId: ctx.workspaceId,
        kind: "dubbing",
        modelId: "dubbing_v2",
        provider: result.provider,
        isDemo: result.isDemo,
        inputText: `Dub (${sourceLang} → ${targetLang}): ${audio.name}`,
        outputAudioPath: saved.relativePath,
        outputFormat: result.extension,
        durationMs: result.durationMs,
        metadataJson: JSON.stringify({
          projectId: result.projectId,
          translatedPreviewText: result.translatedPreviewText,
          notes: result.notes,
        }),
      },
    });

    await recordUsage({
      workspaceId: ctx.workspaceId,
      category: "audio_lab_ops",
      units: 1,
      provider: result.provider,
      isDemo: result.isDemo,
      resourceId: record.id,
    });

    return NextResponse.json(
      {
        generation: {
          ...record,
          audioUrl: `/api/audio/${record.id}`,
          translatedPreviewText: result.translatedPreviewText,
          notes: result.notes,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return handleRouteError(err, "Audio/video dubbing failed");
  }
}
