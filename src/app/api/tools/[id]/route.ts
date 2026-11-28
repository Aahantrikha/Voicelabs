import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await resolveAuthContext(req);
  const { id } = await context.params;
  const existing = await prisma.toolDefinition.findFirst({
    where: { id, workspaceId: ctx.workspaceId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Tool not found" }, { status: 404 });
  }
  await prisma.toolDefinition.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
