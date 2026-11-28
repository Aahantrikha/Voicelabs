import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const PatchNumberSchema = z.object({
  assignedAgentId: z.string().nullable().optional(),
  label: z.string().min(2).max(80).optional(),
  status: z.enum(["active", "paused"]).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await resolveAuthContext(req);
  const { id } = await context.params;
  const existing = await prisma.phoneNumber.findFirst({
    where: { id, workspaceId: ctx.workspaceId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Phone number not found" }, { status: 404 });
  }
  const body = PatchNumberSchema.parse(await req.json());
  const updated = await prisma.phoneNumber.update({
    where: { id },
    data: body,
    include: { assignedAgent: { select: { id: true, name: true } } },
  });
  return NextResponse.json({ number: updated });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await resolveAuthContext(req);
  const { id } = await context.params;
  const existing = await prisma.phoneNumber.findFirst({
    where: { id, workspaceId: ctx.workspaceId },
  });
  if (!existing) {
    return NextResponse.json({ error: "Phone number not found" }, { status: 404 });
  }
  await prisma.phoneNumber.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
