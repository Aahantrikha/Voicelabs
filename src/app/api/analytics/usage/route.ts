import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  const ctx = await resolveAuthContext(req);

  const [
    usageRecords,
    conversationsCount,
    generationsCount,
    transcriptionsCount,
    agentsCount,
    callsCount,
    workspace,
  ] = await Promise.all([
    prisma.usageRecord.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    prisma.conversation.count({ where: { workspaceId: ctx.workspaceId } }),
    prisma.audioGeneration.count({ where: { workspaceId: ctx.workspaceId } }),
    prisma.transcription.count({ where: { workspaceId: ctx.workspaceId } }),
    prisma.agent.count({ where: { workspaceId: ctx.workspaceId } }),
    prisma.callLog.count({ where: { workspaceId: ctx.workspaceId } }),
    prisma.workspace.findUnique({ where: { id: ctx.workspaceId } }),
  ]);

  const totalsByCategory: Record<string, { live: number; demo: number }> = {
    tts_chars: { live: 0, demo: 0 },
    stt_seconds: { live: 0, demo: 0 },
    agent_minutes: { live: 0, demo: 0 },
    llm_tokens: { live: 0, demo: 0 },
    audio_lab_ops: { live: 0, demo: 0 },
  };

  for (const r of usageRecords) {
    if (!totalsByCategory[r.category]) {
      totalsByCategory[r.category] = { live: 0, demo: 0 };
    }
    if (r.isDemo) totalsByCategory[r.category].demo += r.units;
    else totalsByCategory[r.category].live += r.units;
  }

  return NextResponse.json({
    workspace,
    counts: {
      agents: agentsCount,
      conversations: conversationsCount,
      generations: generationsCount,
      transcriptions: transcriptionsCount,
      calls: callsCount,
    },
    totalsByCategory,
    recentUsage: usageRecords.slice(0, 25),
  });
}
