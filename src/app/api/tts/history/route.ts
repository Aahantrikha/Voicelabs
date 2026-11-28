import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { deleteAudioArtifact } from "@/lib/storage";

export async function GET(req: Request) {
  const ctx = await resolveAuthContext(req);
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind")?.trim();

  const items = await prisma.audioGeneration.findMany({
    where: {
      workspaceId: ctx.workspaceId,
      ...(kind ? { kind } : {}),
    },
    include: { voice: { select: { id: true, name: true, accent: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return NextResponse.json({
    history: items.map((item) => ({
      ...item,
      audioUrl: `/api/audio/${item.id}`,
      alignment: item.alignmentJson ? JSON.parse(item.alignmentJson) : null,
    })),
  });
}

export async function DELETE(req: Request) {
  const ctx = await resolveAuthContext(req);
  const id = new URL(req.url).searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }
  const item = await prisma.audioGeneration.findFirst({
    where: { id, workspaceId: ctx.workspaceId },
  });
  if (!item) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (item.outputAudioPath) {
    await deleteAudioArtifact(item.outputAudioPath);
  }
  await prisma.audioGeneration.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
