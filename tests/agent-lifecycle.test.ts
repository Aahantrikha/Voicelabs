import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { POST as ttsPost } from "@/app/api/tts/route";
import { POST as webhookPost } from "@/app/api/telephony/webhook/[provider]/route";
import { AuthError, resolveAuthContext } from "@/lib/auth";
import { loadAgentRuntimeContext, runOrchestratedTurn } from "@/lib/orchestrator/agentEngine";
import { prisma } from "@/lib/prisma";
import { ProviderConfigurationError } from "@/lib/providers/errors";
import { generateAgentTurn } from "@/lib/providers/llm";
import {
  buildVoxForgeSttWsUrl,
  transcribeAudio,
} from "@/lib/providers/stt";
import { streamSpeechPcm16, synthesizeSpeech } from "@/lib/providers/tts";
import {
  generateApiKey,
  isSafeExternalHttpUrl,
  signEphemeralToken,
  signWebhookPayload,
} from "@/lib/security";
import { encodePcm16ToWav, synthesizeDemoSpeechPcm } from "@/lib/storage";
import { attachWebSocketGateway } from "@/server/wsGateway";

function saveAndOverrideServiceEnv(unreachablePorts = true) {
  const keys = [
    "VOXFORGE_STT_URL",
    "VOXFORGE_TTS_URL",
    "VOXFORGE_LLM_URL",
    "VOXFORGE_VOICE_URL",
    "VOXFORGE_INTERNAL_SECRET",
    "WEBHOOK_SIGNING_SECRET",
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  if (unreachablePorts) {
    process.env.VOXFORGE_STT_URL = "http://127.0.0.1:59991";
    process.env.VOXFORGE_TTS_URL = "http://127.0.0.1:59992";
    process.env.VOXFORGE_LLM_URL = "http://127.0.0.1:59993";
    process.env.VOXFORGE_VOICE_URL = "http://127.0.0.1:59994";
  } else {
    process.env.VOXFORGE_STT_URL = "http://127.0.0.1:8101";
    process.env.VOXFORGE_TTS_URL = "http://127.0.0.1:8102";
    process.env.VOXFORGE_LLM_URL = "http://127.0.0.1:8103";
    process.env.VOXFORGE_VOICE_URL = "http://127.0.0.1:8104";
    process.env.VOXFORGE_INTERNAL_SECRET = "test_voxforge_secret";
  }
  return () => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
}

function connectWsAndCollect(url: string): Promise<{
  ws: WebSocket;
  messages: Array<Record<string, unknown>>;
  waitFor: (
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
  waitForClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
}> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    const waiters: Array<(msg: Record<string, unknown>) => void> = [];
    let closed: { code: number; reason: string } | null = null;
    const closeWaiters: Array<(c: { code: number; reason: string }) => void> = [];

    ws.on("message", (raw) => {
      const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
      messages.push(parsed);
      for (const w of [...waiters]) w(parsed);
    });

    ws.on("close", (code, reasonBuf) => {
      closed = { code, reason: reasonBuf.toString() };
      for (const cw of [...closeWaiters]) cw(closed);
    });

    const waitFor = (
      predicate: (msg: Record<string, unknown>) => boolean,
      timeoutMs = 8000,
    ) => {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise<Record<string, unknown>>((res, rej) => {
        const timer = setTimeout(() => {
          rej(
            new Error(
              `Timed out waiting for WS message. Received: ${messages
                .map((m) => String(m.type || m.message_type || "unknown"))
                .join(", ")}`,
            ),
          );
        }, timeoutMs);
        const listener = (msg: Record<string, unknown>) => {
          if (predicate(msg)) {
            clearTimeout(timer);
            const idx = waiters.indexOf(listener);
            if (idx >= 0) waiters.splice(idx, 1);
            res(msg);
          }
        };
        waiters.push(listener);
      });
    };

    const waitForClose = (timeoutMs = 5000) => {
      if (closed) return Promise.resolve(closed);
      return new Promise<{ code: number; reason: string }>((res, rej) => {
        const timer = setTimeout(() => rej(new Error("Timed out waiting for close")), timeoutMs);
        closeWaiters.push((info) => {
          clearTimeout(timer);
          res(info);
        });
      });
    };

    resolve({ ws, messages, waitFor, waitForClose });
  });
}

describe("Production Hardening & Voice Agent E2E Lifecycle", () => {
  let server: Server;
  let wsBaseUrl = "";
  let testWorkspaceId = "";
  let testAgentId = "";
  let testToolId = "";
  let validRawApiKey = "";
  let revokedRawApiKey = "";
  let restoreEnv: (() => void) | null = null;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    const slug = `e2e-ws-${Date.now().toString(36)}`;
    const wsRecord = await prisma.workspace.create({
      data: {
        name: "E2E Test Workspace",
        slug,
        residency: "in-residency",
      },
    });
    testWorkspaceId = wsRecord.id;

    const validKey = generateApiKey();
    validRawApiKey = validKey.rawKey;
    await prisma.apiKey.create({
      data: {
        workspaceId: testWorkspaceId,
        name: "Valid Test Key",
        keyPrefix: validKey.keyPrefix,
        keyHash: validKey.keyHash,
      },
    });

    const revokedKey = generateApiKey();
    revokedRawApiKey = revokedKey.rawKey;
    await prisma.apiKey.create({
      data: {
        workspaceId: testWorkspaceId,
        name: "Revoked Test Key",
        keyPrefix: revokedKey.keyPrefix,
        keyHash: revokedKey.keyHash,
        revokedAt: new Date(),
      },
    });

    const tool = await prisma.toolDefinition.create({
      data: {
        workspaceId: testWorkspaceId,
        name: "lookup_order_status",
        description: "Look up live order status by order ID",
        type: "client",
        parametersSchemaJson: JSON.stringify({
          type: "object",
          properties: { order_id: { type: "string" } },
          required: ["order_id"],
        }),
      },
    });
    testToolId = tool.id;

    const agent = await prisma.agent.create({
      data: {
        workspaceId: testWorkspaceId,
        name: "E2E Lifecycle Agent",
        language: "en",
        firstMessage: "Namaste! How can I assist you today?",
        systemPrompt: "You are a concise support agent.",
        llmProvider: "demo",
        llmModel: "qwen3-1.7b-q4_k_m",
        ttsProvider: "demo",
        ttsModelId: "kokoro-82m-onnx-fp32",
        asrProvider: "voxforge-stt",
        voiceId: null,
        toolLinks: { create: { toolId: testToolId, enabled: true } },
      },
    });
    testAgentId = agent.id;

    server = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    attachWebSocketGateway(server);

    await new Promise<void>((res) => {
      server.listen(0, "127.0.0.1", () => res());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Expected numeric server port");
    }
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
  });

  afterEach(() => {
    restoreEnv?.();
    restoreEnv = null;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await new Promise<void>((res) => server.close(() => res()));
    if (testWorkspaceId) {
      await prisma.workspace.delete({ where: { id: testWorkspaceId } }).catch(() => {});
    }
  });

  it("enforces fail-closed API key authentication without bootstrap fallback", async () => {
    await expect(
      resolveAuthContext(
        new Request("http://localhost/api/agents", {
          headers: { "x-api-key": "invalid-format-key" },
        }),
      ),
    ).rejects.toBeInstanceOf(AuthError);

    await expect(
      resolveAuthContext(
        new Request("http://localhost/api/agents", {
          headers: { Authorization: `Bearer ${revokedRawApiKey}` },
        }),
      ),
    ).rejects.toBeInstanceOf(AuthError);

    const validCtx = await resolveAuthContext(
      new Request("http://localhost/api/agents", {
        headers: { "x-api-key": validRawApiKey },
      }),
    );
    expect(validCtx.authMethod).toBe("api_key");
    expect(validCtx.workspaceId).toBe(testWorkspaceId);
  });

  it("blocks private/loopback/metadata URLs via SSRF guard and rejects unsigned webhooks", async () => {
    expect(isSafeExternalHttpUrl("https://api.example.com/webhooks/orders")).toBe(true);
    expect(isSafeExternalHttpUrl("http://127.0.0.1:8080/admin")).toBe(false);
    expect(isSafeExternalHttpUrl("http://localhost:3000/api/health")).toBe(false);
    expect(isSafeExternalHttpUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeExternalHttpUrl("http://10.0.1.5/internal")).toBe(false);
    expect(isSafeExternalHttpUrl("http://192.168.1.1/")).toBe(false);
    expect(isSafeExternalHttpUrl("http://[::1]:3000/")).toBe(false);

    restoreEnv = saveAndOverrideServiceEnv(true);
    process.env.WEBHOOK_SIGNING_SECRET = "whsec_strict_test";

    const missingSigRes = await webhookPost(
      new Request("http://localhost/api/telephony/webhook/exotel", {
        method: "POST",
        body: JSON.stringify({ callSid: "c1" }),
      }),
      { params: Promise.resolve({ provider: "exotel" }) },
    );
    expect(missingSigRes.status).toBe(401);

    const payload = JSON.stringify({ callSid: "c2", status: "completed" });
    const sig = signWebhookPayload(payload, "whsec_strict_test");
    const validRes = await webhookPost(
      new Request("http://localhost/api/telephony/webhook/exotel", {
        method: "POST",
        headers: { "x-voxforge-signature": sig },
        body: payload,
      }),
      { params: Promise.resolve({ provider: "exotel" }) },
    );
    expect(validRes.status).toBe(200);
  });

  it("refuses Live Mode loudly when self-hosted services are unreachable instead of falling back to Demo", async () => {
    restoreEnv = saveAndOverrideServiceEnv(true);

    await expect(
      synthesizeSpeech({
        text: "Hello",
        voiceId: "voice_anika_in",
        modelId: "kokoro-82m-onnx-fp32",
        outputFormat: "wav",
        mode: "live",
        voiceSettings: {
          stability: 0.5,
          similarity_boost: 0.75,
          style: 0,
          speed: 1,
          use_speaker_boost: true,
        },
      }),
    ).rejects.toThrowError(ProviderConfigurationError);

    await expect(async () => {
      for await (const _chunk of streamSpeechPcm16({
        text: "Stream test",
        voiceId: "voice_anika_in",
        modelId: "kokoro-82m-onnx-fp32",
        outputFormat: "pcm_16000",
        mode: "live",
        voiceSettings: {
          stability: 0.5,
          similarity_boost: 0.75,
          style: 0,
          speed: 1,
          use_speaker_boost: true,
        },
      })) {
        // should throw before first chunk
      }
    }).rejects.toThrowError(ProviderConfigurationError);

    await expect(
      transcribeAudio({
        audioBuffer: Buffer.from("RIFF"),
        fileName: "test.wav",
        mimeType: "audio/wav",
        mode: "live",
      }),
    ).rejects.toThrowError(ProviderConfigurationError);

    await expect(
      generateAgentTurn({
        model: "qwen3-1.7b-q4_k_m",
        temperature: 0.3,
        maxTokens: 128,
        mode: "live",
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toThrowError(ProviderConfigurationError);

    const routeRes = await ttsPost(
      new Request("http://localhost/api/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": validRawApiKey,
        },
        body: JSON.stringify({ text: "Verify live mode refusal", mode: "live" }),
      }),
    );
    expect(routeRes.status).toBe(424);
    const routeJson = (await routeRes.json()) as { missingEnvVars?: string[] };
    expect(routeJson.missingEnvVars).toContain("VOXFORGE_TTS_URL");
  });

  it("streams self-hosted VoxForge PCM16 chunks and handles multi-hop local LLM tool calls", async () => {
    restoreEnv = saveAndOverrideServiceEnv(false);

    let llmCallCount = 0;
    const capturedLlmBodies: Array<Record<string, unknown>> = [];
    let ttsHeaders: Headers | undefined;
    let ttsUrl = "";

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("http://127.0.0.1:8102/v1/tts/stream")) {
        ttsUrl = url;
        ttsHeaders = new Headers(init?.headers);
        // Intentionally odd-sized chunks (5 bytes + 5 bytes) to test PCM16 carryover alignment
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4, 5]));
            controller.enqueue(new Uint8Array([6, 7, 8, 9, 10]));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }

      if (url.startsWith("http://127.0.0.1:8103/v1/chat/completions")) {
        llmCallCount += 1;
        const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        capturedLlmBodies.push(parsedBody);

        if (llmCallCount === 1) {
          return Response.json({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "call_ord_4242",
                      type: "function",
                      function: {
                        name: "lookup_order_status",
                        arguments: JSON.stringify({ order_id: "ORD-4242" }),
                      },
                    },
                  ],
                },
              },
            ],
            usage: { total_tokens: 45 },
          });
        }

        return Response.json({
          choices: [
            {
              message: {
                content: "Order ORD-4242 is confirmed and out for delivery today.",
              },
            },
          ],
          usage: { total_tokens: 60 },
        });
      }

      throw new Error(`Unexpected fetch URL in mock test: ${url}`);
    }) as unknown as typeof fetch;

    const streamedChunks: Buffer[] = [];
    for await (const frame of streamSpeechPcm16({
      text: "Hello India streaming!",
      voiceId: "voice_anika_in",
      modelId: "kokoro-82m-onnx-fp32",
      outputFormat: "pcm_16000",
      residency: "in-residency",
      mode: "live",
      voiceSettings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0,
        speed: 1,
        use_speaker_boost: true,
      },
    })) {
      expect(frame.provider).toBe("voxforge-tts");
      expect(frame.isDemo).toBe(false);
      expect(frame.pcmChunk.length % 2).toBe(0);
      streamedChunks.push(frame.pcmChunk);
    }

    expect(ttsUrl).toBe("http://127.0.0.1:8102/v1/tts/stream");
    expect(ttsHeaders?.get("x-voxforge-service-token")).toBe("test_voxforge_secret");
    expect(Buffer.concat(streamedChunks).length).toBe(10);

    const sttWs = buildVoxForgeSttWsUrl({
      residency: "in-residency",
      languageCode: "en",
    });
    expect(sttWs.url).toContain("ws://127.0.0.1:8101/ws/stt");
    expect(sttWs.headers["x-voxforge-service-token"]).toBe("test_voxforge_secret");

    const ctx = await loadAgentRuntimeContext(testAgentId);
    expect(ctx).not.toBeNull();
    const turnRes = await runOrchestratedTurn({
      ctx: {
        ...ctx!,
        agent: {
          ...ctx!.agent,
          llmProvider: "voxforge-llm",
          llmModel: "qwen3-1.7b-q4_k_m",
        },
      },
      history: [],
      userText: "Check order ORD-4242",
      withAudio: false,
      skipUsage: true,
      mode: "live",
      clientToolBridge: async () => ({
        result: JSON.stringify({ order_id: "ORD-4242", status: "Out for delivery" }),
        isError: false,
      }),
    });

    expect(turnRes.providerMode).toBe("live");
    expect(turnRes.replyText).toContain("ORD-4242");
    expect(llmCallCount).toBe(2);

    const hop2Messages = capturedLlmBodies[1].messages as Array<Record<string, unknown>>;
    const assistantMsgIdx = hop2Messages.findIndex(
      (m) => m.role === "assistant" && Array.isArray(m.tool_calls),
    );
    const toolMsgIdx = hop2Messages.findIndex(
      (m) => m.role === "tool" && m.tool_call_id === "call_ord_4242",
    );
    expect(assistantMsgIdx).toBeGreaterThan(-1);
    expect(toolMsgIdx).toBe(assistantMsgIdx + 1);
  });

  it("streams self-hosted Qwen3 SSE chunks and merges multi-hop tool responses cleanly", async () => {
    restoreEnv = saveAndOverrideServiceEnv(false);

    let callCount = 0;
    const capturedUrls: string[] = [];
    const capturedBodies: Array<Record<string, unknown>> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrls.push(String(input));
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      callCount += 1;

      if (callCount === 1) {
        const ssePayload =
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_9911","function":{"name":"lookup_order_status","arguments":"{\\"order_id\\":\\"ORD-9911\\"}"}}]}}]}\n\ndata: [DONE]\n\n';
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(ssePayload));
              c.close();
            },
          }),
          { status: 200 },
        );
      }

      const sseReply =
        'data: {"choices":[{"delta":{"content":"Order ORD-9911 "}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":"will arrive tomorrow."}}]}\n\ndata: [DONE]\n\n';
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(sseReply));
            c.close();
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const deltas: string[] = [];
    const ctx = await loadAgentRuntimeContext(testAgentId);
    const turn = await runOrchestratedTurn({
      ctx: {
        ...ctx!,
        agent: {
          ...ctx!.agent,
          llmProvider: "voxforge-llm",
          llmModel: "qwen3-1.7b-q4_k_m",
        },
      },
      history: [{ role: "assistant", content: "Welcome!" }],
      userText: "Track order ORD-9911",
      withAudio: false,
      skipUsage: true,
      mode: "live",
      onTokenDelta: (d) => deltas.push(d),
      clientToolBridge: async () => ({
        result: JSON.stringify({ order_id: "ORD-9911", eta: "Tomorrow" }),
        isError: false,
      }),
    });

    expect(callCount).toBe(2);
    expect(capturedUrls[0]).toBe("http://127.0.0.1:8103/v1/chat/completions");
    expect(deltas).toEqual(["Order ORD-9911 ", "will arrive tomorrow."]);
    expect(turn.replyText).toBe("Order ORD-9911 will arrive tomorrow.");
    expect(turn.llmFirstTokenMs).toBeGreaterThanOrEqual(0);
    expect(turn.toolLatencyMs).toBeGreaterThanOrEqual(0);
    const hop2Messages = capturedBodies[1].messages as Array<Record<string, unknown>>;
    const toolTurn = hop2Messages.find((m) => m.role === "tool");
    expect(toolTurn?.tool_call_id).toBe("call_9911");
  });

  it("rejects unauthorized WS connections and completes full Voice Agent lifecycle with tools & barge-in", async () => {
    // 1. Missing token rejected with 1008
    const noTokenClient = await connectWsAndCollect(
      `${wsBaseUrl}/ws/agent?agentId=${encodeURIComponent(testAgentId)}`,
    );
    const noTokenClose = await noTokenClient.waitForClose();
    expect(noTokenClose.code).toBe(1008);

    // 2. Wrong-agent token rejected with 1008
    const wrongAgentToken = signEphemeralToken({
      sub: "user_e2e",
      workspaceId: testWorkspaceId,
      scope: "agent_ws",
      agentId: "different_agent_id",
    });
    const wrongTokenClient = await connectWsAndCollect(
      `${wsBaseUrl}/ws/agent?agentId=${encodeURIComponent(testAgentId)}&token=${encodeURIComponent(
        wrongAgentToken,
      )}`,
    );
    const wrongTokenClose = await wrongTokenClient.waitForClose();
    expect(wrongTokenClose.code).toBe(1008);

    // 3. Valid token full lifecycle (Demo Mode for isolated test)
    const token = signEphemeralToken({
      sub: "user_e2e",
      workspaceId: testWorkspaceId,
      scope: "agent_ws",
      agentId: testAgentId,
      mode: "demo",
    });

    const tStart = Date.now();
    const client = await connectWsAndCollect(
      `${wsBaseUrl}/ws/agent?agentId=${encodeURIComponent(testAgentId)}&token=${encodeURIComponent(
        token,
      )}&mode=demo`,
    );

    const meta = await client.waitFor(
      (m) => m.type === "conversation_initiation_metadata",
    );
    const convId = String(
      (meta.conversation_initiation_metadata_event as Record<string, unknown>)
        .conversation_id,
    );
    expect(convId.length).toBeGreaterThan(3);

    client.ws.send(
      JSON.stringify({
        type: "conversation_initiation_client_data",
        dynamic_variables: { customer_name: "Aahan" },
      }),
    );

    await client.waitFor((m) => m.type === "agent_response");
    await client.waitFor((m) => m.type === "audio");

    // Simulate noisy mic PCM16 frame to verify VAD + barge-in interruption
    const { pcm } = synthesizeDemoSpeechPcm("Hello agent interrupt test", {
      baseFreqHz: 220,
    });
    const loudChunk = Buffer.from(pcm.buffer, pcm.byteOffset, Math.min(pcm.byteLength, 3200));
    client.ws.send(JSON.stringify({ user_audio_chunk: loudChunk.toString("base64") }));
    await client.waitFor((m) => m.type === "vad_score");

    client.ws.send(JSON.stringify({ type: "interrupt" }));
    await client.waitFor((m) => m.type === "interruption");

    client.ws.send(JSON.stringify({ type: "user_audio_commit" }));
    await client.waitFor((m) => m.type === "tentative_user_transcript");

    // Send user turn triggering client tool call + reply + streamed audio
    client.ws.send(
      JSON.stringify({
        type: "user_message",
        text: "Please track my order ORD-8899",
      }),
    );

    const toolCallMsg = await client.waitFor((m) => m.type === "client_tool_call");
    const tc = toolCallMsg.client_tool_call as {
      tool_name: string;
      tool_call_id: string;
    };
    expect(tc.tool_name).toBe("lookup_order_status");

    client.ws.send(
      JSON.stringify({
        type: "client_tool_result",
        tool_call_id: tc.tool_call_id,
        result: JSON.stringify({ order_id: "ORD-8899", status: "Out for delivery" }),
        is_error: false,
      }),
    );

    await client.waitFor((m) => m.type === "agent_tool_response");
    const latencyMsg = await client.waitFor((m) => m.type === "latency_metrics");
    const metrics = latencyMsg.latency_metrics_event as {
      ttfa_ms: number;
      turn_latency_ms: number;
    };
    expect(metrics.ttfa_ms).toBeGreaterThanOrEqual(0);
    expect(metrics.turn_latency_ms).toBeGreaterThanOrEqual(metrics.ttfa_ms);

    const totalMs = Date.now() - tStart;
    expect(totalMs).toBeLessThan(10_000);

    client.ws.close(1000, "E2E done");
    await client.waitForClose();
    await new Promise((r) => setTimeout(r, 150));

    const persisted = await prisma.conversation.findUnique({
      where: { id: convId },
      include: { turns: true },
    });
    expect(persisted?.status).toBe("ended");
    expect(persisted?.interruptionCount).toBeGreaterThanOrEqual(1);
    expect(persisted?.turns.length).toBeGreaterThanOrEqual(4);

    // 4. Verify /ws/stt handshake and transcript commit
    const sttToken = signEphemeralToken({
      sub: "user_e2e",
      workspaceId: testWorkspaceId,
      scope: "stt_ws",
      mode: "demo",
    });
    const sttClient = await connectWsAndCollect(
      `${wsBaseUrl}/ws/stt?token=${encodeURIComponent(sttToken)}&mode=demo`,
    );
    await sttClient.waitFor((m) => m.message_type === "session_started");
    const wavDemo = encodePcm16ToWav(pcm.subarray(0, 4000), 16000);
    sttClient.ws.send(
      JSON.stringify({
        message_type: "input_audio_chunk",
        audio_base_64: wavDemo.subarray(44).toString("base64"),
        commit: true,
        sample_rate: 16000,
      }),
    );
    const sttCommitted = await sttClient.waitFor(
      (m) => m.message_type === "committed_transcript_with_timestamps",
    );
    expect(String(sttCommitted.text || "")).toContain("Demo STT");
    sttClient.ws.close(1000);
  });
});
