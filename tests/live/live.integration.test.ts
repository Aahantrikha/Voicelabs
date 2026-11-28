import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
  getInternalServiceHeaders,
  getInternalServiceSecret,
  getSelfHostedServiceAvailability,
  getSelfHostedServicesConfig,
} from "@/lib/env";
import { runOrchestratedTurn } from "@/lib/orchestrator/agentEngine";
import { prisma } from "@/lib/prisma";
import { generateAgentTurn } from "@/lib/providers/llm";
import { transcribeAudio } from "@/lib/providers/stt";
import { streamSpeechPcm16, synthesizeSpeech } from "@/lib/providers/tts";
import { signEphemeralToken } from "@/lib/security";
import { encodePcm16ToWav } from "@/lib/storage";
import { attachWebSocketGateway } from "@/server/wsGateway";

function connectWs(url: string) {
  return new Promise<{
    ws: WebSocket;
    messages: Array<Record<string, unknown>>;
    waitFor: (
      pred: (m: Record<string, unknown>) => boolean,
      timeoutMs?: number,
    ) => Promise<Record<string, unknown>>;
    waitForClose: () => Promise<{ code: number; reason: string }>;
  }>((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: Array<Record<string, unknown>> = [];
    const waiters: Array<(m: Record<string, unknown>) => void> = [];
    let closed: { code: number; reason: string } | null = null;
    const closeWaiters: Array<(c: { code: number; reason: string }) => void> = [];

    ws.on("error", (err) => reject(err));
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
      pred: (m: Record<string, unknown>) => boolean,
      timeoutMs = 35_000,
    ) => {
      const hit = messages.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise<Record<string, unknown>>((res, rej) => {
        const timer = setTimeout(
          () =>
            rej(
              new Error(
                `WS waitFor timeout (${timeoutMs}ms). Received: ${messages
                  .map((m) => String(m.type || m.message_type || "msg"))
                  .join(", ")}`,
              ),
            ),
          timeoutMs,
        );
        const fn = (m: Record<string, unknown>) => {
          if (pred(m)) {
            clearTimeout(timer);
            const idx = waiters.indexOf(fn);
            if (idx >= 0) waiters.splice(idx, 1);
            res(m);
          }
        };
        waiters.push(fn);
      });
    };

    const waitForClose = () =>
      closed
        ? Promise.resolve(closed)
        : new Promise<{ code: number; reason: string }>((res) =>
            closeWaiters.push(res),
          );

    ws.on("open", () => resolve({ ws, messages, waitFor, waitForClose }));
  });
}

function killProcessTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
    });
  } else {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // ignore
      }
    }
  }
}

describe("Offline Self-Hosted VoxForge Integration Suite (Zero External AI APIs)", () => {
  const originalFetch = globalThis.fetch;
  const externalFetchAttempts: string[] = [];

  let supervisorProc: ChildProcess | null = null;
  let liveServer: Server | null = null;
  let wsBaseUrl = "";
  let tempWorkspaceId = "";
  let tempAgentId = "";

  beforeAll(async () => {
    process.env.VOXFORGE_OFFLINE = "1";
    process.env.HF_HUB_OFFLINE = "1";
    process.env.TRANSFORMERS_OFFLINE = "1";
    if (!process.env.VOXFORGE_INTERNAL_SECRET) {
      process.env.VOXFORGE_INTERNAL_SECRET = getInternalServiceSecret();
    }

    // Strict Zero-External-Network Guard on global fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      let parsed: URL;
      try {
        parsed = new URL(urlStr);
      } catch {
        return originalFetch(input, init);
      }
      if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
        externalFetchAttempts.push(urlStr);
        throw new Error(`NETWORK INDEPENDENCE VIOLATION: blocked external request to ${urlStr}`);
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const initialAvail = await getSelfHostedServiceAvailability("in-residency");
    if (!initialAvail.allReady) {
      const rootDir = process.cwd();
      const pythonExe = path.join(rootDir, "services", ".venv", "Scripts", "python.exe");
      supervisorProc = spawn(
        pythonExe,
        ["-m", "services.voxforge_orchestrator.supervisor"],
        {
          cwd: rootDir,
          env: {
            ...process.env,
            VOXFORGE_OFFLINE: "1",
            HF_HUB_OFFLINE: "1",
            TRANSFORMERS_OFFLINE: "1",
            VOXFORGE_INTERNAL_SECRET: getInternalServiceSecret(),
          },
          stdio: "pipe",
        },
      );

      const deadline = Date.now() + 75_000;
      let ready = false;
      while (Date.now() < deadline) {
        if (supervisorProc.exitCode !== null) {
          throw new Error(
            `voxforge_orchestrator supervisor exited prematurely with code ${supervisorProc.exitCode}`,
          );
        }
        const avail = await getSelfHostedServiceAvailability("in-residency");
        if (avail.allReady) {
          ready = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 600));
      }
      if (!ready) {
        throw new Error("Timed out waiting for self-hosted VoxForge services to become ready.");
      }
    }

    const wsRec = await prisma.workspace.create({
      data: {
        name: "Offline Self-Hosted Test Workspace",
        slug: `offline-e2e-${Date.now().toString(36)}`,
        residency: "in-residency",
      },
    });
    tempWorkspaceId = wsRec.id;

    const doc = await prisma.knowledgeDocument.create({
      data: {
        workspaceId: tempWorkspaceId,
        name: "India Return Policy",
        contentText:
          "Customers in India can return damaged items within 14 days for an instant UPI refund.",
        usageMode: "rag",
        charCount: 86,
        chunks: {
          create: [
            {
              chunkIndex: 0,
              content:
                "Customers in India can return damaged items within 14 days for an instant UPI refund.",
              keywordsJson: JSON.stringify(["return", "14", "days", "upi", "refund", "india"]),
            },
          ],
        },
      },
    });

    const tool = await prisma.toolDefinition.create({
      data: {
        workspaceId: tempWorkspaceId,
        name: "lookup_order_status",
        description: "Lookup customer order tracking details by order_id",
        type: "client",
        parametersSchemaJson: JSON.stringify({
          type: "object",
          properties: { order_id: { type: "string" } },
          required: ["order_id"],
        }),
      },
    });

    const agent = await prisma.agent.create({
      data: {
        workspaceId: tempWorkspaceId,
        name: "Offline Self-Hosted Support Agent",
        language: "en",
        firstMessage: "Hello, welcome to VoxForge offline support.",
        systemPrompt:
          "You are a helpful, ultra-concise voice assistant. Always use lookup_order_status when asked about an order ID. Answer in 1 to 2 short sentences.",
        llmProvider: "voxforge-llm",
        llmModel: "qwen3-1.7b-q4_k_m",
        ttsProvider: "voxforge-tts",
        ttsModelId: "kokoro-82m-onnx-fp32",
        voiceId: "voice_anika_in",
        asrProvider: "voxforge-stt",
        interruptionEnabled: true,
        toolLinks: { create: { toolId: tool.id, enabled: true } },
        knowledgeLinks: { create: { documentId: doc.id } },
      },
    });
    tempAgentId = agent.id;

    liveServer = createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    attachWebSocketGateway(liveServer);
    await new Promise<void>((res) => liveServer!.listen(0, "127.0.0.1", () => res()));
    const addr = liveServer.address();
    if (addr && typeof addr !== "string") {
      wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
    }
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    if (liveServer) {
      await new Promise<void>((res) => liveServer!.close(() => res()));
    }
    if (tempWorkspaceId) {
      await prisma.workspace.delete({ where: { id: tempWorkspaceId } }).catch(() => {});
    }
    if (supervisorProc) {
      killProcessTree(supervisorProc.pid);
      supervisorProc = null;
    }
  });

  it("enforces fail-closed internal auth and confirms offline health across all 4 services", async () => {
    const cfg = getSelfHostedServicesConfig("in-residency");
    const avail = await getSelfHostedServiceAvailability("in-residency");
    expect(avail.allReady).toBe(true);
    expect(avail.offlineMode).toBe(true);

    const unauthTts = await fetch(`${cfg.ttsUrl}/v1/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Unauthorized test" }),
    });
    expect(unauthTts.status).toBe(401);

    const unauthLlm = await fetch(`${cfg.llmUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }),
    });
    expect(unauthLlm.status).toBe(401);
  });

  it("supports voice catalog, deterministic Kokoro voice design, and consent enforcement", async () => {
    const cfg = getSelfHostedServicesConfig("in-residency");
    const headers = getInternalServiceHeaders();

    const listRes = await fetch(`${cfg.voiceUrl}/v1/voices`, { headers });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { voices: Array<{ id: string }> };
    expect(listJson.voices.length).toBeGreaterThanOrEqual(4);

    // Design a custom voice via vector blend
    const designRes = await fetch(`${cfg.voiceUrl}/v1/voices/design`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Offline Studio Host",
        description: "Warm confident bilingual female presenter voice",
        gender: "female",
        accent: "Indian English",
        language: "en",
      }),
    });
    expect(designRes.status).toBe(201);
    const designed = (await designRes.json()) as { voice: { id: string } };
    expect(designed.voice.id).toMatch(/^vf_design_/);

    // Synthesize using the newly designed speaker tensor offline
    const ttsRes = await synthesizeSpeech({
      text: "Designed speaker voice verified offline.",
      voiceId: designed.voice.id,
      modelId: "kokoro-82m-onnx-fp32",
      outputFormat: "wav",
      mode: "live",
      voiceSettings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0,
        speed: 1.0,
        use_speaker_boost: true,
      },
    });
    expect(ttsRes.provider).toBe("voxforge-tts");
    expect(ttsRes.isDemo).toBe(false);
    expect(ttsRes.audioBuffer.toString("ascii", 0, 4)).toBe("RIFF");

    // Verify consent rejection in voxforge-voice clone endpoint
    const badCloneForm = new FormData();
    badCloneForm.append("name", "Unconsented");
    badCloneForm.append("consent_verified", "false");
    badCloneForm.append("consent_statement", "none");
    badCloneForm.append(
      "sample",
      new Blob([new Uint8Array(ttsRes.audioBuffer)], { type: "audio/wav" }),
      "sample.wav",
    );
    const cloneReject = await fetch(`${cfg.voiceUrl}/v1/voices/clone`, {
      method: "POST",
      headers,
      body: badCloneForm,
    });
    expect(cloneReject.status).toBe(400);
  });

  it("verifies English + Hindi batch WAV TTS and low-latency PCM16 streaming TTFA", async () => {
    const batchEn = await synthesizeSpeech({
      text: "Hello India. Your VoxForge speech service is operating completely offline.",
      voiceId: "voice_anika_in",
      modelId: "kokoro-82m-onnx-fp32",
      outputFormat: "wav",
      mode: "live",
      voiceSettings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0,
        speed: 1.0,
        use_speaker_boost: true,
      },
    });
    expect(batchEn.provider).toBe("voxforge-tts");
    expect(batchEn.isDemo).toBe(false);
    expect(batchEn.audioBuffer.toString("ascii", 0, 4)).toBe("RIFF");

    const batchHi = await synthesizeSpeech({
      text: "नमस्ते भारत। यह स्थानीय आवाज़ है।",
      voiceId: "voice_kavya_in",
      languageCode: "hi",
      modelId: "kokoro-82m-onnx-fp32",
      outputFormat: "wav",
      mode: "live",
      voiceSettings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0,
        speed: 1.0,
        use_speaker_boost: true,
      },
    });
    expect(batchHi.provider).toBe("voxforge-tts");
    expect(batchHi.audioBuffer.length).toBeGreaterThan(2000);

    const streamStart = Date.now();
    let ttfaMs = -1;
    let totalBytes = 0;
    for await (const chunk of streamSpeechPcm16({
      text: "First clause plays right away, and the second clause continues smoothly offline.",
      voiceId: "voice_anika_in",
      modelId: "kokoro-82m-onnx-fp32",
      outputFormat: "pcm_16000",
      mode: "live",
      voiceSettings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0,
        speed: 1.0,
        use_speaker_boost: true,
      },
    })) {
      if (ttfaMs < 0) ttfaMs = Date.now() - streamStart;
      expect(chunk.provider).toBe("voxforge-tts");
      expect(chunk.isDemo).toBe(false);
      expect(chunk.pcmChunk.length % 2).toBe(0);
      totalBytes += chunk.pcmChunk.length;
    }
    const streamTotalMs = Date.now() - streamStart;
    expect(ttfaMs).toBeGreaterThanOrEqual(0);
    expect(totalBytes).toBeGreaterThan(16_000);
    console.info(`[OFFLINE TTS] batchBytes=${batchEn.audioBuffer.length} streamTTFA=${ttfaMs}ms streamTotal=${streamTotalMs}ms pcmBytes=${totalBytes}`);
  });

  it("verifies faster-whisper batch STT and live /ws/stt streaming transcription", async () => {
    const speech = await synthesizeSpeech({
      text: "Please check order one zero four two and refund status.",
      voiceId: "voice_george_uk",
      modelId: "kokoro-82m-onnx-fp32",
      outputFormat: "wav",
      mode: "live",
      voiceSettings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0,
        speed: 1.0,
        use_speaker_boost: true,
      },
    });

    const t0 = Date.now();
    const batchStt = await transcribeAudio({
      audioBuffer: speech.audioBuffer,
      fileName: "offline-order.wav",
      mimeType: "audio/wav",
      languageCode: "en",
      mode: "live",
    });
    const batchSttMs = Date.now() - t0;
    expect(batchStt.provider).toBe("voxforge-stt");
    expect(batchStt.isDemo).toBe(false);
    expect(batchStt.text.toLowerCase()).toMatch(/order|refund/);
    expect(batchStt.words.length).toBeGreaterThanOrEqual(5);

    const sttToken = signEphemeralToken({
      sub: "offline_user",
      workspaceId: tempWorkspaceId,
      scope: "stt_ws",
      mode: "live",
    });
    const client = await connectWs(
      `${wsBaseUrl}/ws/stt?token=${encodeURIComponent(sttToken)}&mode=live`,
    );
    await client.waitFor((m) => m.message_type === "session_started");

    const rawPcm = speech.audioBuffer.subarray(44);
    for (let off = 0; off < rawPcm.length; off += 16000) {
      const slice = rawPcm.subarray(off, off + 16000);
      client.ws.send(
        JSON.stringify({
          message_type: "input_audio_chunk",
          audio_base_64: slice.toString("base64"),
          commit: off + 16000 >= rawPcm.length,
          sample_rate: 16000,
          language_code: "en",
        }),
      );
    }

    const committed = await client.waitFor(
      (m) => m.message_type === "committed_transcript_with_timestamps",
      25_000,
    );
    expect(String(committed.text || "").toLowerCase()).toMatch(/order|refund/);
    client.ws.close(1000);
    console.info(`[OFFLINE STT] batchMs=${batchSttMs} text="${batchStt.text}" wsText="${String(committed.text)}"`);
  });

  it("verifies Qwen3-1.7B SSE streaming and multi-hop tool calling + full offline /ws/agent barge-in", async () => {
    const deltas: string[] = [];
    let ttft = -1;
    const t0 = Date.now();
    const llmRes = await generateAgentTurn({
      model: "qwen3-1.7b-q4_k_m",
      temperature: 0.2,
      maxTokens: 120,
      mode: "live",
      messages: [
        { role: "system", content: "Reply briefly in one sentence." },
        { role: "user", content: "Say hello to India offline." },
      ],
      onTokenDelta: (d) => {
        if (ttft < 0) ttft = Date.now() - t0;
        deltas.push(d);
      },
    });
    expect(llmRes.provider).toBe("voxforge-llm");
    expect(llmRes.isDemo).toBe(false);
    expect(deltas.length).toBeGreaterThan(0);
    expect(llmRes.text.length).toBeGreaterThan(2);
    console.info(`[OFFLINE LLM] Qwen3 SSE ttft=${ttft}ms total=${Date.now() - t0}ms tokens=${llmRes.tokensUsed}`);

    // Full WebSocket /ws/agent offline voice conversation (Spoken PCM -> STT -> RAG+Qwen3+Tool -> Kokoro PCM16 -> Barge-in)
    const token = signEphemeralToken({
      sub: "offline_voice_user",
      workspaceId: tempWorkspaceId,
      scope: "agent_ws",
      agentId: tempAgentId,
      mode: "live",
    });

    const client = await connectWs(
      `${wsBaseUrl}/ws/agent?agentId=${encodeURIComponent(tempAgentId)}&token=${encodeURIComponent(token)}&mode=live`,
    );
    const meta = await client.waitFor((m) => m.type === "conversation_initiation_metadata");
    const convId = String(
      (meta.conversation_initiation_metadata_event as Record<string, unknown>).conversation_id,
    );

    await client.waitFor((m) => m.type === "agent_response");
    await client.waitFor((m) => m.type === "audio");

    // Allow gateway's internal /ws/stt bridge to finish handshake
    await new Promise((r) => setTimeout(r, 300));

    // Speak Turn 1 via real Kokoro audio -> real faster-whisper -> Qwen3 + RAG + client_tool_call
    const spokenTurn1 = await synthesizeSpeech({
      text: "Please track order ORD-4092.",
      voiceId: "voice_raju_in",
      modelId: "kokoro-82m-onnx-fp32",
      outputFormat: "pcm_16000",
      mode: "live",
      voiceSettings: {
        stability: 0.5,
        similarity_boost: 0.75,
        style: 0,
        speed: 1.0,
        use_speaker_boost: true,
      },
    });
    const spokenPcm = spokenTurn1.audioBuffer.subarray(44);
    for (let off = 0; off < spokenPcm.length; off += 6400) {
      client.ws.send(
        JSON.stringify({
          user_audio_chunk: spokenPcm.subarray(off, off + 6400).toString("base64"),
        }),
      );
      await new Promise((r) => setTimeout(r, 40));
    }
    client.ws.send(JSON.stringify({ type: "user_audio_commit" }));

    const toolCallMsg = await client.waitFor((m) => m.type === "client_tool_call", 35_000);
    const tc = toolCallMsg.client_tool_call as {
      tool_call_id: string;
      tool_name: string;
    };
    expect(tc.tool_name).toBe("lookup_order_status");

    client.ws.send(
      JSON.stringify({
        type: "client_tool_result",
        tool_call_id: tc.tool_call_id,
        result: JSON.stringify({
          order_id: "ORD-4092",
          status: "Out for delivery via BlueDart",
          eta: "Today 6:00 PM",
        }),
        is_error: false,
      }),
    );

    const turn1Response = await client.waitFor(
      (m) => {
        if (m.type !== "agent_response") return false;
        const txt = String((m.agent_response_event as Record<string, unknown>)?.agent_response || "");
        return txt !== "Hello, welcome to VoxForge offline support.";
      },
      35_000,
    );
    const reply1 = String((turn1Response.agent_response_event as Record<string, unknown>).agent_response);
    expect(reply1.toLowerCase()).toMatch(/4092|bluedart|delivery/);

    const metricsMsg = await client.waitFor((m) => m.type === "latency_metrics", 30_000);
    const lm = metricsMsg.latency_metrics_event as Record<string, unknown>;
    expect(lm.tts_provider).toBe("voxforge-tts");
    expect(lm.llm_provider).toBe("voxforge-llm");
    expect(lm.is_demo).toBe(false);

    // Turn 2 + Barge-in interruption during response
    const prevMsgCount = client.messages.length;
    client.ws.send(
      JSON.stringify({
        type: "user_message",
        text: "What is your return policy?",
      }),
    );
    await client.waitFor(
      (m) => client.messages.indexOf(m) >= prevMsgCount && m.type === "audio",
      35_000,
    );
    client.ws.send(JSON.stringify({ type: "interrupt" }));
    await client.waitFor(
      (m) => client.messages.indexOf(m) >= prevMsgCount && m.type === "interruption",
    );

    client.ws.close(1000, "Offline E2E complete");
    await client.waitForClose();
    await new Promise((r) => setTimeout(r, 200));

    const persisted = await prisma.conversation.findUnique({
      where: { id: convId },
      include: { turns: true },
    });
    expect(persisted?.status).toBe("ended");
    expect(persisted?.providerMode).toBe("live");
    expect(persisted?.interruptionCount).toBeGreaterThanOrEqual(1);
    expect(persisted?.turns.length).toBeGreaterThanOrEqual(4);
    expect(externalFetchAttempts).toEqual([]);
    console.info(
      `[OFFLINE AGENT] convId=${convId} ttfa=${String(lm.ttfa_ms)}ms llmTTFT=${String(lm.llm_first_token_ms)}ms externalFetch=${externalFetchAttempts.length}`,
    );
  });

  it("runOrchestratedTurn direct RAG + tool check offline", async () => {
    const turn = await runOrchestratedTurn({
      ctx: {
        agent: {
          id: tempAgentId,
          workspaceId: tempWorkspaceId,
          name: "Direct Offline Turn",
          language: "en",
          firstMessage: "Hi",
          systemPrompt: "Answer clearly and briefly using retrieved policy context.",
          llmProvider: "voxforge-llm",
          llmModel: "qwen3-1.7b-q4_k_m",
          temperature: 0.2,
          maxTokens: 128,
          ttsProvider: "voxforge-tts",
          ttsModelId: "kokoro-82m-onnx-fp32",
          voiceId: "voice_anika_in",
          asrProvider: "voxforge-stt",
          asrQuality: "high",
          turnTimeoutSecs: 7,
          maxDurationSecs: 600,
          interruptionEnabled: true,
          guardrailsJson: "{}",
          dynamicVariablesJson: "{}",
        },
        residency: "in-residency",
        zeroRetentionMode: true,
        tools: [],
        documents: [
          {
            name: "Return Policy",
            usageMode: "rag",
            contentText: "",
            chunks: [
              {
                content: "Damaged items in India can be returned within 14 days for an instant UPI refund.",
                keywordsJson: JSON.stringify(["return", "14", "days", "upi", "refund", "india"]),
              },
            ],
          },
        ],
      },
      history: [],
      userText: "How many days do I have to return a damaged item in India?",
      withAudio: false,
      skipUsage: true,
      mode: "live",
    });
    expect(turn.providerMode).toBe("live");
    expect(turn.llmProvider).toBe("voxforge-llm");
    expect(turn.replyText).toMatch(/14/);
    expect(externalFetchAttempts).toEqual([]);
  });
});
