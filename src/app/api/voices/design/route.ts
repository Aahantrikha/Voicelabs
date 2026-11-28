import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import {
  getInternalServiceHeaders,
  getSelfHostedServicesConfig,
} from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { synthesizeSpeech } from "@/lib/providers/tts";
import { saveAudioArtifact } from "@/lib/storage";

const DesignSchema = z.object({
  voiceName: z.string().min(2).max(80),
  voiceDescription: z.string().min(10).max(500),
  sampleText: z.string().min(10).max(500).optional(),
  accent: z.string().max(60).optional(),
  language: z.string().max(16).optional(),
});

export async function POST(req: Request) {
  const ctx = await resolveAuthContext(req);
  try {
    const body = DesignSchema.parse(await req.json());
    const text =
      body.sampleText ||
      `Hello! This is a style-blended voice preview matching: ${body.voiceDescription.slice(0, 100)}.`;

    let designedId: string | null = null;
    try {
      const cfg = getSelfHostedServicesConfig(ctx.residency);
      const res = await fetch(`${cfg.voiceUrl}/v1/voices/design`, {
        method: "POST",
        headers: {
          ...getInternalServiceHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: body.voiceName.trim(),
          description: body.voiceDescription.trim(),
          accent: body.accent || "English",
          language: body.language || "en",
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const created = (await res.json()) as { voice?: { id?: string } };
        designedId = created.voice?.id ?? null;
      }
    } catch {
      // Fallback to direct TTS synthesis if voice service offline in auto mode
    }

    const tts = await synthesizeSpeech({
      text,
      voiceId: designedId || body.voiceName,
      externalVoiceId: designedId,
      modelId: "kokoro-82m-onnx-fp32",
      outputFormat: "wav",
      voiceSettings: {
        stability: 0.48,
        similarity_boost: 0.78,
        style: 0.2,
        speed: 1.0,
        use_speaker_boost: true,
      },
      residency: ctx.residency,
    });

    const saved = await saveAudioArtifact("voices", tts.extension, tts.audioBuffer);

    const voice = await prisma.voice.create({
      data: {
        workspaceId: ctx.workspaceId,
        externalVoiceId: designedId,
        name: body.voiceName.trim(),
        description: body.voiceDescription.trim(),
        category: "designed",
        provider: tts.provider,
        accent: body.accent || "Designed",
        language: body.language || "en",
        useCase: "designed",
        sampleFilePath: saved.relativePath,
      },
    });

    return NextResponse.json(
      {
        voice,
        previewBase64: tts.audioBuffer.toString("base64"),
        contentType: tts.contentType,
        isDemo: tts.isDemo,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid voice design input", issues: err.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: "Voice design failed" }, { status: 500 });
  }
}
