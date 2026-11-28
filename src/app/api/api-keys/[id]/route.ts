import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await resolveAuthContext(req);
  const { id } = await context.params;
  const existing = await prisma.apiKey.findFirst({
    where: { id, workspaceId: ctx.workspaceId },
  });
  if (!existing) {
    return NextResponse.json({ error: "API key not found" }, { status: 404 });
  }
  await prisma.apiKey.update({
    where: { id },
    data: { revokedAt: new Date() },
  });
  return NextResponse.json({ ok: true });
}
