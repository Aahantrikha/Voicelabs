import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { deleteAudioArtifact } from "@/lib/storage";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await resolveAuthContext(req);
  const { id } = await context.params;
  const voice = await prisma.voice.findFirst({
    where: { id, workspaceId: ctx.workspaceId },
  });
  if (!voice) {
    return NextResponse.json(
      { error: "Custom voice not found in workspace" },
      { status: 404 },
    );
  }
  if (voice.sampleFilePath) {
    await deleteAudioArtifact(voice.sampleFilePath);
  }
  await prisma.voice.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
