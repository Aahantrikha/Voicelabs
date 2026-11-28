import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import {
  loadAgentRuntimeContext,
  runOrchestratedTurn,
} from "@/lib/orchestrator/agentEngine";
import { prisma } from "@/lib/prisma";
import type { LLMMessage } from "@/lib/providers/types";
import { checkRateLimit } from "@/lib/security";

const SimulateSchema = z.object({
  scenarioName: z.string().min(2).max(100).default("Ad-hoc Test"),
  messages: z.array(z.string().min(1)).min(1).max(10),
  withAudio: z.boolean().default(false),
  mode: z.enum(["live", "demo", "auto"]).default("auto"),
  expectedKeywords: z.array(z.string()).optional(),
  dynamicVariables: z.record(z.string()).optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`sim:${ctx.workspaceId}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded for agent simulation" },
        { status: 429 },
      );
    }

    const { id } = await context.params;
    const runtimeCtx = await loadAgentRuntimeContext(id);

    if (!runtimeCtx || runtimeCtx.agent.workspaceId !== ctx.workspaceId) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }

    const body = SimulateSchema.parse(await req.json());
    const history: LLMMessage[] = [];
    if (runtimeCtx.agent.firstMessage) {
      history.push({ role: "assistant", content: runtimeCtx.agent.firstMessage });
    }

    const providerMode =
      body.mode === "live"
        ? "live"
        : body.mode === "demo" || runtimeCtx.agent.llmProvider === "demo"
          ? "demo"
          : "auto";

    const conversation = runtimeCtx.zeroRetentionMode
      ? null
      : await prisma.conversation.create({
          data: {
            workspaceId: ctx.workspaceId,
            agentId: runtimeCtx.agent.id,
            channel: "text_sim",
            status: "active",
            providerMode,
          },
        });

    let turnIdx = 0;
    const transcript: Array<{
      role: string;
      text: string;
      toolCalls?: unknown[];
      guardrail?: unknown;
      latencyMs?: number;
      audioBase64?: string;
      audioFormat?: string;
    }> = [];

    if (runtimeCtx.agent.firstMessage) {
      transcript.push({ role: "agent", text: runtimeCtx.agent.firstMessage });
      if (conversation) {
        await prisma.conversationTurn.create({
          data: {
            conversationId: conversation.id,
            turnIndex: ++turnIdx,
            role: "agent",
            content: runtimeCtx.agent.firstMessage,
          },
        });
      }
    }

    let guardrailTriggered = false;
    let totalLatency = 0;

    for (const userMsg of body.messages) {
      transcript.push({ role: "user", text: userMsg });
      if (conversation) {
        await prisma.conversationTurn.create({
          data: {
            conversationId: conversation.id,
            turnIndex: ++turnIdx,
            role: "user",
            content: userMsg,
          },
        });
      }

      const turnRes = await runOrchestratedTurn({
        ctx: runtimeCtx,
        history,
        userText: userMsg,
        dynamicVariables: body.dynamicVariables,
        withAudio: body.withAudio,
        mode: body.mode,
      });

      totalLatency += turnRes.latencyMs;
      if (turnRes.guardrail?.blocked) guardrailTriggered = true;

      history.push({ role: "user", content: userMsg });
      history.push({ role: "assistant", content: turnRes.replyText });

      for (const tc of turnRes.toolTrace) {
        if (conversation) {
          await prisma.conversationTurn.create({
            data: {
              conversationId: conversation.id,
              turnIndex: ++turnIdx,
              role: "tool",
              content: tc.result,
              toolName: tc.toolName,
              toolCallId: tc.toolCallId,
              toolResultJson: tc.result,
            },
          });
        }
      }

      if (conversation) {
        await prisma.conversationTurn.create({
          data: {
            conversationId: conversation.id,
            turnIndex: ++turnIdx,
            role: "agent",
            content: turnRes.replyText,
            latencyMs: turnRes.latencyMs,
          },
        });
      }

      transcript.push({
        role: "agent",
        text: turnRes.replyText,
        toolCalls: turnRes.toolTrace,
        guardrail: turnRes.guardrail,
        latencyMs: turnRes.latencyMs,
        audioBase64: turnRes.audioBase64,
        audioFormat: turnRes.audioFormat,
      });

      if (turnRes.sessionEnded) break;
    }

    const avgLatencyMs = Math.round(totalLatency / body.messages.length);
    if (conversation) {
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          status: guardrailTriggered ? "guardrail_terminated" : "ended",
          endedAt: new Date(),
          avgLatencyMs,
          guardrailTriggered,
          callSuccessful: true,
        },
      });
    }

    // Score expected keywords if provided
    const combinedAgentText = transcript
      .filter((t) => t.role === "agent")
      .map((t) => t.text.toLowerCase())
      .join(" ");
    const criteria = (body.expectedKeywords ?? []).map((kw) => ({
      keyword: kw,
      matched: combinedAgentText.includes(kw.toLowerCase()),
    }));
    const passed =
      criteria.length === 0 ? true : criteria.every((c) => c.matched);
    const score =
      criteria.length === 0
        ? 1
        : criteria.filter((c) => c.matched).length / criteria.length;

    const evalRun = await prisma.agentEvaluationRun.create({
      data: {
        agentId: runtimeCtx.agent.id,
        scenarioName: body.scenarioName,
        simulatedUserPrompt: body.messages.join(" | "),
        criteriaJson: JSON.stringify(criteria),
        passed,
        score,
        transcriptJson: JSON.stringify(
          transcript.map(({ audioBase64: _a, ...rest }) => rest),
        ),
        rationale: passed
          ? "All simulation checks passed."
          : "Some expected keywords were absent from agent responses.",
      },
    });

    return NextResponse.json({
      conversationId: conversation?.id ?? null,
      evalRun,
      transcript,
      avgLatencyMs,
    });
  } catch (err) {
    return handleRouteError(err, "Simulation failed");
  }
}
