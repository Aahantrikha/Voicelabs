import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { synthesizeSpeech } from "@/lib/providers/tts";
import { checkRateLimit } from "@/lib/security";
import { saveAudioArtifact } from "@/lib/storage";
import { recordUsage } from "@/lib/usage";

const TtsRequestSchema = z.object({
  text: z.string().min(1).max(5000),
  voiceId: z.string().min(1).default("voice_anika_in"),
  modelId: z.string().min(1).default("kokoro-82m-onnx-fp32"),
  outputFormat: z.string().default("wav"),
  languageCode: z.string().max(16).optional(),
  mode: z.enum(["live", "demo", "auto"]).default("auto"),
  preferredProvider: z
    .enum(["auto", "voxforge-tts", "demo"])
    .default("auto"),
  voiceSettings: z
    .object({
      stability: z.number().min(0).max(1).default(0.5),
      similarity_boost: z.number().min(0).max(1).default(0.75),
      style: z.number().min(0).max(1).default(0),
      speed: z.number().min(0.7).max(1.2).default(1.0),
      use_speaker_boost: z.boolean().default(true),
    })
    .default({
      stability: 0.5,
      similarity_boost: 0.75,
      style: 0,
      speed: 1.0,
      use_speaker_boost: true,
    }),
});

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`tts:${ctx.workspaceId}`, 40, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded for TTS generation" },
        { status: 429 },
      );
    }

    const body = TtsRequestSchema.parse(await req.json());
    const voice = await prisma.voice.findFirst({
      where: {
        id: body.voiceId,
        OR: [{ workspaceId: null }, { workspaceId: ctx.workspaceId }],
      },
    });

    const effectiveMode =
      body.preferredProvider === "demo" ? "demo" : body.mode;

    const result = await synthesizeSpeech({
      text: body.text.trim(),
      voiceId: voice?.id || body.voiceId,
      externalVoiceId:
        voice?.externalVoiceId ??
        (!voice && !body.voiceId.startsWith("voice_") ? body.voiceId : null),
      modelId: body.modelId,
      outputFormat: body.outputFormat,
      languageCode: body.languageCode,
      voiceSettings: body.voiceSettings,
      residency: ctx.residency,
      preferredProvider: body.preferredProvider,
      mode: effectiveMode,
    });

    const saved = await saveAudioArtifact(
      "tts",
      result.extension,
      result.audioBuffer,
    );

    const generation = await prisma.audioGeneration.create({
      data: {
        workspaceId: ctx.workspaceId,
        voiceId: voice?.id ?? null,
        kind: "tts",
        modelId: body.modelId,
        provider: result.provider,
        isDemo: result.isDemo,
        inputText: body.text.trim(),
        outputAudioPath: saved.relativePath,
        outputFormat: result.extension,
        durationMs: result.durationMs,
        characterCount: body.text.trim().length,
        settingsJson: JSON.stringify(body.voiceSettings),
        alignmentJson: result.alignment
          ? JSON.stringify(result.alignment)
          : null,
        status: "completed",
      },
    });

    await recordUsage({
      workspaceId: ctx.workspaceId,
      category: "tts_chars",
      units: body.text.trim().length,
      provider: result.provider,
      isDemo: result.isDemo,
      resourceId: generation.id,
    });

    return NextResponse.json(
      {
        generation: {
          ...generation,
          audioUrl: `/api/audio/${generation.id}`,
          alignment: result.alignment ?? null,
        },
      },
      {
        status: 201,
        headers: {
          "X-Provider-Mode": result.isDemo ? "demo" : result.provider,
        },
      },
    );
  } catch (err) {
    return handleRouteError(err, "Speech generation failed");
  }
}
