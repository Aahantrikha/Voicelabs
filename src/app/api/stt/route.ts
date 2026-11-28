import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { transcribeAudio } from "@/lib/providers/stt";
import type { ExecutionMode } from "@/lib/providers/types";
import { checkRateLimit } from "@/lib/security";
import { recordUsage } from "@/lib/usage";

export async function GET(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const history = await prisma.transcription.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ history });
  } catch (err) {
    return handleRouteError(err, "Failed to list transcriptions");
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`stt:${ctx.workspaceId}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json({ error: "Invalid multipart data" }, { status: 400 });
    }

    const file = formData.get("file");
    const languageCode =
      String(formData.get("languageCode") ?? "").trim() || undefined;
    const diarize = formData.get("diarize") === "true";
    const tagAudioEvents = formData.get("tagAudioEvents") !== "false";
    const rawMode = String(formData.get("mode") ?? "auto");
    const mode: ExecutionMode =
      rawMode === "live" || rawMode === "demo" ? rawMode : "auto";

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: "A non-empty audio/video file is required" },
        { status: 400 },
      );
    }
    if (file.size > 25 * 1024 * 1024) {
      return NextResponse.json(
        { error: "File exceeds 25 MB upload limit" },
        { status: 400 },
      );
    }

    const audioBuffer = Buffer.from(await file.arrayBuffer());
    const sttRes = await transcribeAudio({
      audioBuffer,
      fileName: file.name,
      mimeType: file.type || "audio/wav",
      languageCode,
      diarize,
      tagAudioEvents,
      residency: ctx.residency,
      mode,
    });

    const saved = await prisma.transcription.create({
      data: {
        workspaceId: ctx.workspaceId,
        modelId:
          sttRes.provider === "voxforge-stt"
            ? "faster-whisper-base"
            : sttRes.provider,
        provider: sttRes.provider,
        isDemo: sttRes.isDemo,
        languageCode: sttRes.languageCode,
        diarize,
        sourceFileName: file.name,
        durationMs: sttRes.durationMs,
        fullText: sttRes.text,
        wordsJson: JSON.stringify(sttRes.words),
      },
    });

    await recordUsage({
      workspaceId: ctx.workspaceId,
      category: "stt_seconds",
      units: Math.max(1, Math.round(sttRes.durationMs / 1000)),
      provider: sttRes.provider,
      isDemo: sttRes.isDemo,
      resourceId: saved.id,
    });

    return NextResponse.json(
      {
        transcription: {
          ...saved,
          words: sttRes.words,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return handleRouteError(err, "Transcription failed");
  }
}
