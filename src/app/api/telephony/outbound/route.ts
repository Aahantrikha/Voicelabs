import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import {
  loadAgentRuntimeContext,
  runOrchestratedTurn,
} from "@/lib/orchestrator/agentEngine";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/security";

const OutboundCallSchema = z.object({
  phoneNumberId: z.string().min(1),
  agentId: z.string().min(1),
  toNumber: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, "Destination must be E.164 format"),
  simulatedCallerPrompt: z.string().max(400).optional(),
});

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`telephony:out:${ctx.workspaceId}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded for outbound calls" },
        { status: 429 },
      );
    }

    const body = OutboundCallSchema.parse(await req.json());
    const phone = await prisma.phoneNumber.findFirst({
      where: { id: body.phoneNumberId, workspaceId: ctx.workspaceId },
    });
    if (!phone) {
      return NextResponse.json(
        { error: "Configured phone number not found" },
        { status: 404 },
      );
    }

    const runtimeCtx = await loadAgentRuntimeContext(body.agentId);
    if (!runtimeCtx || runtimeCtx.agent.workspaceId !== ctx.workspaceId) {
      return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }

    if (body.toNumber.startsWith("+91") && phone.residency !== "in-residency") {
      return NextResponse.json(
        {
          error:
            "Domestic Anchored Terms not met: cannot place +91 call from non-India residency line.",
        },
        { status: 400 },
      );
    }

    let isLiveCarrier = false;
    let carrierSid: string | null = null;

    if (
      phone.provider === "twilio" &&
      process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN
    ) {
      // Real Twilio outbound API call hook when credentials exist
      const sid = process.env.TWILIO_ACCOUNT_SID;
      const auth = Buffer.from(
        `${sid}:${process.env.TWILIO_AUTH_TOKEN}`,
      ).toString("base64");
      const twRes = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`,
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            To: body.toNumber,
            From: phone.phoneNumber,
            Twiml: `<Response><Say>${runtimeCtx.agent.firstMessage}</Say></Response>`,
          }),
        },
      );
      if (twRes.ok) {
        const twJson = (await twRes.json()) as { sid?: string };
        isLiveCarrier = true;
        carrierSid = twJson.sid ?? null;
      }
    }

    // Create conversation trace for this call
    const conversation = await prisma.conversation.create({
      data: {
        workspaceId: ctx.workspaceId,
        agentId: runtimeCtx.agent.id,
        channel: "telephony",
        status: "ended",
        providerMode: isLiveCarrier ? "live" : "demo",
        durationSecs: 24,
        callSuccessful: true,
        endedAt: new Date(),
      },
    });

    const callerLine =
      body.simulatedCallerPrompt ||
      "Hello, can you check my order ORD-4092 and refund policy?";

    const turnRes = await runOrchestratedTurn({
      ctx: runtimeCtx,
      history: [{ role: "assistant", content: runtimeCtx.agent.firstMessage }],
      userText: callerLine,
      withAudio: false,
    });

    await prisma.conversationTurn.createMany({
      data: [
        {
          conversationId: conversation.id,
          turnIndex: 1,
          role: "agent",
          content: runtimeCtx.agent.firstMessage,
        },
        {
          conversationId: conversation.id,
          turnIndex: 2,
          role: "user",
          content: callerLine,
        },
        {
          conversationId: conversation.id,
          turnIndex: 3,
          role: "agent",
          content: turnRes.replyText,
          latencyMs: turnRes.latencyMs,
        },
      ],
    });

    const callLog = await prisma.callLog.create({
      data: {
        workspaceId: ctx.workspaceId,
        phoneNumberId: phone.id,
        agentId: runtimeCtx.agent.id,
        conversationId: conversation.id,
        direction: "outbound",
        fromNumber: phone.phoneNumber,
        toNumber: body.toNumber,
        provider: phone.provider,
        status: turnRes.transferredTo ? "transferred" : "completed",
        transferTarget: turnRes.transferredTo ?? null,
        durationSecs: 24,
        metadataJson: JSON.stringify({
          isDemo: !isLiveCarrier,
          carrierSid,
          residency: phone.residency,
          wsBridge:
            phone.provider === "exotel"
              ? "voxforge://in-residency/ws/telephony/exotel"
              : undefined,
        }),
      },
      include: {
        agent: { select: { id: true, name: true } },
        phoneNumber: { select: { id: true, phoneNumber: true, provider: true } },
      },
    });

    return NextResponse.json(
      {
        callLog,
        isDemo: !isLiveCarrier,
        previewTurn: {
          greeting: runtimeCtx.agent.firstMessage,
          caller: callerLine,
          agentReply: turnRes.replyText,
          transferredTo: turnRes.transferredTo,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return handleRouteError(err, "Outbound call dispatch failed");
  }
}
