import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readAudioArtifact } from "@/lib/storage";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await resolveAuthContext(req);
  const { id } = await context.params;
  const item = await prisma.audioGeneration.findFirst({
    where: { id, workspaceId: ctx.workspaceId },
  });

  if (!item || !item.outputAudioPath) {
    return NextResponse.json({ error: "Audio artifact not found" }, { status: 404 });
  }

  try {
    const data = await readAudioArtifact(item.outputAudioPath);
    const contentType =
      item.outputFormat === "mp3"
        ? "audio/mpeg"
        : item.outputFormat === "opus"
          ? "audio/ogg"
          : "audio/wav";

    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(data.length),
        "Content-Disposition": `inline; filename="${item.kind}-${item.id}.${item.outputFormat}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "Audio file missing on disk" }, { status: 404 });
  }
}
