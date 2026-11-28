import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  const ctx = await resolveAuthContext(req);
  const agentId = new URL(req.url).searchParams.get("agentId")?.trim();

  const conversations = await prisma.conversation.findMany({
    where: {
      workspaceId: ctx.workspaceId,
      ...(agentId ? { agentId } : {}),
    },
    include: {
      agent: { select: { id: true, name: true } },
      _count: { select: { turns: true } },
    },
    orderBy: { startedAt: "desc" },
    take: 50,
  });

  return NextResponse.json({ conversations });
}
