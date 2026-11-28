import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const ctx = await resolveAuthContext(req);
  const { id } = await context.params;
  const conversation = await prisma.conversation.findFirst({
    where: { id, workspaceId: ctx.workspaceId },
    include: {
      agent: { select: { id: true, name: true, llmModel: true, ttsModelId: true } },
      turns: { orderBy: { turnIndex: "asc" } },
    },
  });
  if (!conversation) {
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );
  }
  return NextResponse.json({ conversation });
}
