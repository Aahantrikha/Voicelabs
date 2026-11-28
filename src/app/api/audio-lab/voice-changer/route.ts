import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { convertVoiceChanger } from "@/lib/providers/audioLab";
import type { ExecutionMode } from "@/lib/providers/types";
import { checkRateLimit } from "@/lib/security";
import { saveAudioArtifact } from "@/lib/storage";
import { recordUsage } from "@/lib/usage";

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`sts:${ctx.workspaceId}`, 25, 60_000);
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
    const voiceId = String(formData.get("voiceId") ?? "voice_anika_in");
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

    const voice = await prisma.voice.findFirst({
      where: {
        id: voiceId,
        OR: [{ workspaceId: null }, { workspaceId: ctx.workspaceId }],
      },
    });
    const result = await convertVoiceChanger({
      audioBuffer: Buffer.from(await audio.arrayBuffer()),
      fileName: audio.name,
      mimeType: audio.type || "audio/wav",
      voiceId,
      externalVoiceId: voice?.externalVoiceId,
      residency: ctx.residency,
      mode,
    });

    const saved = await saveAudioArtifact("sts", result.extension, result.audioBuffer);
    const record = await prisma.audioGeneration.create({
      data: {
        workspaceId: ctx.workspaceId,
        voiceId: voice?.id ?? null,
        kind: "voice_changer",
        modelId: "voxforge-sts-dsp-v1",
        provider: result.provider,
        isDemo: result.isDemo,
        inputText: `Voice Changer (${audio.name} → ${voice?.name ?? voiceId})`,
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
    return handleRouteError(err, "Voice changer failed");
  }
}
