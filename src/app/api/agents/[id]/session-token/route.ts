import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import {
  getSelfHostedServiceAvailability,
  getSelfHostedServicesConfig,
} from "@/lib/env";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { ProviderConfigurationError } from "@/lib/providers/errors";
import { signEphemeralToken } from "@/lib/security";

const SessionTokenBodySchema = z
  .object({
    mode: z.enum(["live", "demo", "auto"]).optional(),
  })
  .optional();

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await resolveAuthContext(req);
    const { id } = await context.params;

    let bodyMode: "live" | "demo" | "auto" | undefined;
    try {
      const rawText = await req.text();
      if (rawText.trim()) {
        const parsed = SessionTokenBodySchema.parse(JSON.parse(rawText));
        bodyMode = parsed?.mode;
      }
    } catch (parseErr) {
      if (parseErr instanceof z.ZodError) throw parseErr;
    }

    const agent = await prisma.agent.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!agent) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }

    const avail = await getSelfHostedServiceAvailability(ctx.residency);

    if (bodyMode === "live") {
      const cfg = getSelfHostedServicesConfig(ctx.residency);
      const missing: string[] = [];
      if (agent.llmProvider !== "demo" && !avail.llm) {
        missing.push(`VOXFORGE_LLM_URL (${cfg.llmUrl})`);
      }
      if (agent.ttsProvider !== "demo" && !avail.tts) {
        missing.push(`VOXFORGE_TTS_URL (${cfg.ttsUrl})`);
      }
      if (agent.asrProvider !== "browser_demo" && !avail.stt) {
        missing.push(`VOXFORGE_STT_URL (${cfg.sttUrl})`);
      }

      if (missing.length > 0) {
        throw new ProviderConfigurationError(
          `Cannot start Live Mode agent session. Required self-hosted services offline: ${missing.join(", ")}. Start them via npm run services:start.`,
          "voxforge-orchestrator",
          missing,
        );
      }
    }

    const wsToken = signEphemeralToken({
      sub: ctx.userId,
      workspaceId: ctx.workspaceId,
      scope: "agent_ws",
      agentId: agent.id,
      ...(bodyMode ? { mode: bodyMode } : {}),
    });

    const modeSuffix = bodyMode ? `&mode=${encodeURIComponent(bodyMode)}` : "";

    return NextResponse.json({
      token: wsToken,
      wsPath: `/ws/agent?agentId=${encodeURIComponent(agent.id)}&token=${encodeURIComponent(wsToken)}${modeSuffix}`,
      services: avail,
      residency: ctx.residency,
      mode: bodyMode ?? "auto",
      expiresInSeconds: 600,
    });
  } catch (err) {
    return handleRouteError(err, "Failed to mint agent session token");
  }
}
