import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/security";

export async function GET(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const agents = await prisma.agent.findMany({
      where: { workspaceId: ctx.workspaceId },
      include: {
        voice: { select: { id: true, name: true, accent: true, language: true } },
        toolLinks: { include: { tool: true } },
        knowledgeLinks: {
          include: { document: { select: { id: true, name: true, charCount: true } } },
        },
        _count: { select: { conversations: true, evalRuns: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
    return NextResponse.json({ agents });
  } catch (err) {
    return handleRouteError(err, "Failed to list agents");
  }
}

const CreateAgentSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(400).optional(),
  language: z.string().min(2).max(16).default("en"),
  firstMessage: z.string().min(1).max(500),
  systemPrompt: z.string().min(5).max(8000),
  llmProvider: z.string().default("auto"),
  llmModel: z.string().default("qwen3-1.7b-q4_k_m"),
  temperature: z.number().min(0).max(1).default(0.5),
  maxTokens: z.number().int().min(64).max(4096).default(512),
  ttsProvider: z.string().default("auto"),
  ttsModelId: z.string().default("kokoro-82m-onnx-fp32"),
  voiceId: z.string().nullable().optional(),
  asrProvider: z
    .enum(["voxforge-stt", "whisper", "browser_demo"])
    .default("voxforge-stt"),
  asrQuality: z.enum(["high", "low"]).default("high"),
  turnTimeoutSecs: z.number().int().min(2).max(30).default(7),
  maxDurationSecs: z.number().int().min(30).max(3600).default(600),
  interruptionEnabled: z.boolean().default(true),
  guardrailsJson: z.string().optional(),
  dynamicVariablesJson: z.string().optional(),
  toolIds: z.array(z.string()).optional(),
  knowledgeDocIds: z.array(z.string()).optional(),
});

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`agents:create:${ctx.workspaceId}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded for agent creation" },
        { status: 429 },
      );
    }

    const body = CreateAgentSchema.parse(await req.json());

    let resolvedVoiceId: string | null = null;
    if (body.voiceId) {
      const voice = await prisma.voice.findFirst({
        where: {
          id: body.voiceId,
          OR: [{ workspaceId: null }, { workspaceId: ctx.workspaceId }],
        },
      });
      if (!voice) {
        return NextResponse.json(
          { error: "Selected voice does not exist in workspace" },
          { status: 400 },
        );
      }
      resolvedVoiceId = voice.id;
    } else if (body.voiceId === undefined) {
      const defaultVoice = await prisma.voice.findFirst({
        where: {
          id: "voice_anika_in",
          OR: [{ workspaceId: null }, { workspaceId: ctx.workspaceId }],
        },
        select: { id: true },
      });
      resolvedVoiceId = defaultVoice?.id ?? null;
    }

    const uniqueToolIds = [...new Set(body.toolIds ?? [])];
    if (uniqueToolIds.length > 0) {
      const ownedToolsCount = await prisma.toolDefinition.count({
        where: { id: { in: uniqueToolIds }, workspaceId: ctx.workspaceId },
      });
      if (ownedToolsCount !== uniqueToolIds.length) {
        return NextResponse.json(
          { error: "One or more tools do not belong to your workspace" },
          { status: 400 },
        );
      }
    }

    const uniqueDocIds = [...new Set(body.knowledgeDocIds ?? [])];
    if (uniqueDocIds.length > 0) {
      const ownedDocsCount = await prisma.knowledgeDocument.count({
        where: { id: { in: uniqueDocIds }, workspaceId: ctx.workspaceId },
      });
      if (ownedDocsCount !== uniqueDocIds.length) {
        return NextResponse.json(
          { error: "One or more knowledge documents do not belong to your workspace" },
          { status: 400 },
        );
      }
    }

    const agent = await prisma.agent.create({
      data: {
        workspaceId: ctx.workspaceId,
        name: body.name.trim(),
        description: body.description?.trim(),
        language: body.language,
        firstMessage: body.firstMessage.trim(),
        systemPrompt: body.systemPrompt.trim(),
        llmProvider: body.llmProvider,
        llmModel: body.llmModel,
        temperature: body.temperature,
        maxTokens: body.maxTokens,
        ttsProvider: body.ttsProvider,
        ttsModelId: body.ttsModelId,
        voiceId: resolvedVoiceId,
        asrProvider: body.asrProvider,
        asrQuality: body.asrQuality,
        turnTimeoutSecs: body.turnTimeoutSecs,
        maxDurationSecs: body.maxDurationSecs,
        interruptionEnabled: body.interruptionEnabled,
        ...(body.guardrailsJson ? { guardrailsJson: body.guardrailsJson } : {}),
        ...(body.dynamicVariablesJson
          ? { dynamicVariablesJson: body.dynamicVariablesJson }
          : {}),
        ...(uniqueToolIds.length > 0
          ? {
              toolLinks: {
                create: uniqueToolIds.map((toolId) => ({ toolId, enabled: true })),
              },
            }
          : {}),
        ...(uniqueDocIds.length > 0
          ? {
              knowledgeLinks: {
                create: uniqueDocIds.map((documentId) => ({ documentId })),
              },
            }
          : {}),
      },
      include: {
        voice: true,
        toolLinks: { include: { tool: true } },
        knowledgeLinks: { include: { document: true } },
      },
    });
    return NextResponse.json({ agent }, { status: 201 });
  } catch (err) {
    return handleRouteError(err, "Failed to create agent");
  }
}
