import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await resolveAuthContext(req);
    const { id } = await context.params;
    const agent = await prisma.agent.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
      include: {
        voice: true,
        toolLinks: { include: { tool: true } },
        knowledgeLinks: {
          include: { document: { include: { chunks: true } } },
        },
        evalRuns: { orderBy: { createdAt: "desc" }, take: 10 },
        conversations: { orderBy: { startedAt: "desc" }, take: 10 },
      },
    });
    if (!agent) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }
    return NextResponse.json({ agent });
  } catch (err) {
    return handleRouteError(err, "Failed to load agent");
  }
}

const UpdateAgentSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  description: z.string().max(400).nullable().optional(),
  language: z.string().min(2).max(16).optional(),
  firstMessage: z.string().min(1).max(500).optional(),
  systemPrompt: z.string().min(5).max(8000).optional(),
  llmProvider: z.string().optional(),
  llmModel: z.string().optional(),
  temperature: z.number().min(0).max(1).optional(),
  maxTokens: z.number().int().min(64).max(4096).optional(),
  ttsProvider: z.string().optional(),
  ttsModelId: z.string().optional(),
  voiceId: z.string().nullable().optional(),
  asrProvider: z
    .enum(["voxforge-stt", "whisper", "browser_demo"])
    .optional(),
  asrQuality: z.enum(["high", "low"]).optional(),
  turnTimeoutSecs: z.number().int().min(2).max(30).optional(),
  maxDurationSecs: z.number().int().min(30).max(3600).optional(),
  interruptionEnabled: z.boolean().optional(),
  guardrailsJson: z.string().optional(),
  dynamicVariablesJson: z.string().optional(),
  toolIds: z.array(z.string()).optional(),
  knowledgeDocIds: z.array(z.string()).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await resolveAuthContext(req);
    const { id } = await context.params;
    const existing = await prisma.agent.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!existing) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }

    const body = UpdateAgentSchema.parse(await req.json());
    const { toolIds, knowledgeDocIds, ...fields } = body;

    if (fields.voiceId) {
      const voice = await prisma.voice.findFirst({
        where: {
          id: fields.voiceId,
          OR: [{ workspaceId: null }, { workspaceId: ctx.workspaceId }],
        },
        select: { id: true },
      });
      if (!voice) {
        return NextResponse.json(
          { error: "Selected voice does not exist in workspace" },
          { status: 400 },
        );
      }
    }

    const uniqueToolIds =
      toolIds !== undefined ? [...new Set(toolIds)] : undefined;
    if (uniqueToolIds && uniqueToolIds.length > 0) {
      const count = await prisma.toolDefinition.count({
        where: { id: { in: uniqueToolIds }, workspaceId: ctx.workspaceId },
      });
      if (count !== uniqueToolIds.length) {
        return NextResponse.json(
          { error: "One or more tools do not belong to your workspace" },
          { status: 400 },
        );
      }
    }

    const uniqueDocIds =
      knowledgeDocIds !== undefined ? [...new Set(knowledgeDocIds)] : undefined;
    if (uniqueDocIds && uniqueDocIds.length > 0) {
      const count = await prisma.knowledgeDocument.count({
        where: { id: { in: uniqueDocIds }, workspaceId: ctx.workspaceId },
      });
      if (count !== uniqueDocIds.length) {
        return NextResponse.json(
          { error: "One or more knowledge documents do not belong to your workspace" },
          { status: 400 },
        );
      }
    }

    if (uniqueToolIds !== undefined) {
      await prisma.agentToolLink.deleteMany({ where: { agentId: id } });
      if (uniqueToolIds.length > 0) {
        await prisma.agentToolLink.createMany({
          data: uniqueToolIds.map((toolId) => ({ agentId: id, toolId, enabled: true })),
        });
      }
    }

    if (uniqueDocIds !== undefined) {
      await prisma.agentKnowledgeLink.deleteMany({ where: { agentId: id } });
      if (uniqueDocIds.length > 0) {
        await prisma.agentKnowledgeLink.createMany({
          data: uniqueDocIds.map((documentId) => ({ agentId: id, documentId })),
        });
      }
    }

    const updated = await prisma.agent.update({
      where: { id },
      data: {
        ...fields,
        version: existing.version + 1,
      },
      include: {
        voice: true,
        toolLinks: { include: { tool: true } },
        knowledgeLinks: { include: { document: true } },
      },
    });
    return NextResponse.json({ agent: updated });
  } catch (err) {
    return handleRouteError(err, "Failed to update agent");
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await resolveAuthContext(req);
    const { id } = await context.params;
    const existing = await prisma.agent.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!existing) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }
    await prisma.agent.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err, "Failed to delete agent");
  }
}
