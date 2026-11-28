import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { isolateVoiceAudio } from "@/lib/providers/audioLab";
import type { ExecutionMode } from "@/lib/providers/types";
import { checkRateLimit } from "@/lib/security";
import { saveAudioArtifact } from "@/lib/storage";
import { recordUsage } from "@/lib/usage";

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`isolator:${ctx.workspaceId}`, 25, 60_000);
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
    const rawMode = String(formData.get("mode") ?? "auto");
    const mode: ExecutionMode =
      rawMode === "live" || rawMode === "demo" ? rawMode : "auto";

    if (!(audio instanceof File) || audio.size === 0) {
      return NextResponse.json({ error: "Audio file is required" }, { status: 400 });
    }
    if (audio.size > 25 * 1024 * 1024) {
      return NextResponse.json(
        { error: "File exceeds 25 MB upload limit" },
        { status: 400 },
      );
    }

    const result = await isolateVoiceAudio({
      audioBuffer: Buffer.from(await audio.arrayBuffer()),
      fileName: audio.name,
      mimeType: audio.type || "audio/wav",
      residency: ctx.residency,
      mode,
    });

    const saved = await saveAudioArtifact(
      "isolator",
      result.extension,
      result.audioBuffer,
    );
    const record = await prisma.audioGeneration.create({
      data: {
        workspaceId: ctx.workspaceId,
        kind: "voice_isolator",
        modelId: "audio_isolation",
        provider: result.provider,
        isDemo: result.isDemo,
        inputText: `Voice Isolator (${audio.name})`,
        outputAudioPath: saved.relativePath,
        outputFormat: result.extension,
        durationMs: result.durationMs,
        metadataJson: JSON.stringify({ notes: result.notes }),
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
      { generation: { ...record, audioUrl: `/api/audio/${record.id}`, notes: result.notes } },
      { status: 201 },
    );
  } catch (err) {
    return handleRouteError(err, "Voice isolation failed");
  }
}
