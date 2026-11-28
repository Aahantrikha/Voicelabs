import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { generateSoundEffect } from "@/lib/providers/audioLab";
import { checkRateLimit } from "@/lib/security";
import { saveAudioArtifact } from "@/lib/storage";
import { recordUsage } from "@/lib/usage";

const SfxSchema = z.object({
  prompt: z.string().min(2).max(400),
  durationSeconds: z.number().min(0.5).max(10).default(2.5),
  loop: z.boolean().default(false),
  mode: z.enum(["live", "demo", "auto"]).default("auto"),
});

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`sfx:${ctx.workspaceId}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const body = SfxSchema.parse(await req.json());
    const result = await generateSoundEffect({
      prompt: body.prompt.trim(),
      durationSeconds: body.durationSeconds,
      loop: body.loop,
      residency: ctx.residency,
      mode: body.mode,
    });

    const saved = await saveAudioArtifact(
      "sfx",
      result.extension,
      result.audioBuffer,
    );

    const record = await prisma.audioGeneration.create({
      data: {
        workspaceId: ctx.workspaceId,
        kind: "sfx",
        modelId: "voxforge-sfx-dsp-v1",
        provider: result.provider,
        isDemo: result.isDemo,
        inputText: body.prompt.trim(),
        outputAudioPath: saved.relativePath,
        outputFormat: result.extension,
        durationMs: result.durationMs,
        metadataJson: JSON.stringify({ loop: body.loop, notes: result.notes }),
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
    return handleRouteError(err, "SFX generation failed");
  }
}
