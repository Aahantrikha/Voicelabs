import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { logger } from "../lib/logger";
import {
  loadAgentRuntimeContext,
  runOrchestratedTurn,
} from "../lib/orchestrator/agentEngine";
import { prisma } from "../lib/prisma";
import {
  ProviderConfigurationError,
  ProviderUpstreamError,
} from "../lib/providers/errors";
import {
  buildVoxForgeSttWsUrl,
  transcribeAudio,
} from "../lib/providers/stt";
import { streamSpeechPcm16 } from "../lib/providers/tts";
import type { ExecutionMode, LLMMessage } from "../lib/providers/types";
import { verifyEphemeralToken } from "../lib/security";
import { encodePcm16ToWav } from "../lib/storage";
import { recordUsage } from "../lib/usage";

function computePcm16Rms(pcmBuffer: Buffer): number {
  const samples = Math.floor(pcmBuffer.length / 2);
  if (samples === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const sample = pcmBuffer.readInt16LE(i * 2) / 32768;
    sum += sample * sample;
  }
  return Math.sqrt(sum / samples);
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function emitWsError(ws: WebSocket, err: unknown, fallback = "Session error"): void {
  if (err instanceof ProviderConfigurationError) {
    sendJson(ws, {
      type: "error",
      error: {
        message: err.message,
        code: "provider_not_configured",
        provider: err.provider,
        missingEnvVars: err.missingEnvVars,
      },
    });
    return;
  }
  if (err instanceof ProviderUpstreamError) {
    sendJson(ws, {
      type: "error",
      error: {
        message: err.message,
        code: "provider_upstream_error",
        provider: err.provider,
      },
    });
    return;
  }
  sendJson(ws, {
    type: "error",
    error: {
      message: err instanceof Error ? err.message : fallback,
      code: "internal_error",
    },
  });
}

async function handleAgentWebSocket(ws: WebSocket, reqUrl: URL): Promise<void> {
  const requestedAgentId = reqUrl.searchParams.get("agentId")?.trim() || "";
  const token = reqUrl.searchParams.get("token")?.trim() || "";
  const tokenPayload = token ? verifyEphemeralToken(token) : null;

  if (
    !tokenPayload ||
    tokenPayload.scope !== "agent_ws" ||
    !tokenPayload.agentId ||
    (requestedAgentId && requestedAgentId !== tokenPayload.agentId)
  ) {
    sendJson(ws, {
      type: "error",
      error: {
        message: "Unauthorized WebSocket session token",
        code: "unauthorized",
      },
    });
    ws.close(1008, "Unauthorized");
    return;
  }

  const resolvedAgentId = tokenPayload.agentId;
  const rawMode = reqUrl.searchParams.get("mode")?.trim();
  let executionMode: ExecutionMode =
    tokenPayload.mode ??
    (rawMode === "live" || rawMode === "demo" ? rawMode : "auto");

  const maybeCtx = await loadAgentRuntimeContext(resolvedAgentId);
  if (!maybeCtx || maybeCtx.agent.workspaceId !== tokenPayload.workspaceId) {
    sendJson(ws, {
      type: "error",
      error: { message: "Agent not found in workspace", code: "not_found" },
    });
    ws.close(1008, "Agent not found");
    return;
  }
  const ctx = maybeCtx;

  const startedAt = Date.now();
  let eventId = 1;
  let turnIndex = 0;
  let interruptionCount = 0;
  let isAgentSpeaking = false;
  let usedLiveProvider = false;
  let currentTurnAbort: AbortController | null = null;
  let dynamicVariables: Record<string, string> = {};
  const contextualUpdates = new Map<string, string>();
  const history: LLMMessage[] = [];
  const pendingClientTools = new Map<
    string,
    { resolve: (v: { result: string; isError: boolean }) => void; timer: NodeJS.Timeout }
  >();

  // Create persisted Conversation record unless zeroRetentionMode is active
  const conversation = ctx.zeroRetentionMode
    ? null
    : await prisma.conversation.create({
        data: {
          workspaceId: ctx.agent.workspaceId,
          agentId: ctx.agent.id,
          channel: "web_ws",
          status: "active",
          providerMode:
            executionMode === "live"
              ? "live"
              : executionMode === "demo" || ctx.agent.llmProvider === "demo"
                ? "demo"
                : "auto",
        },
      });

  const conversationId =
    conversation?.id ?? `ephemeral_${Date.now().toString(36)}`;

  // Audio capture accumulation buffer for server-side VAD fallback / Whisper
  let audioChunks: Buffer[] = [];
  let bufferedBytes = 0;
  const MAX_UTTERANCE_BYTES = 16000 * 2 * 15; // 15s @ 16kHz PCM16
  let speechActive = false;
  let isFlushing = false;
  let lastSpeechAt = 0;
  let bargeInFrames = 0;

  // Optional direct self-hosted voxforge-stt Realtime WS upstream for low-latency streaming STT
  let sttWs: WebSocket | null = null;
  let sttWsReady = false;

  const initRealtimeStt = () => {
    if (
      sttWs ||
      executionMode === "demo" ||
      ctx.agent.asrProvider === "browser_demo"
    ) {
      return;
    }
    try {
      const { url: sttWsUrl, headers: sttHeaders } = buildVoxForgeSttWsUrl({
        residency: ctx.residency,
        languageCode: ctx.agent.language,
      });
      sttWs = new WebSocket(sttWsUrl, { headers: sttHeaders });
      sttWs.on("open", () => {
        sttWsReady = true;
      });
      sttWs.on("message", (rawStt) => {
        try {
          const ev = JSON.parse(rawStt.toString()) as {
            message_type?: string;
            text?: string;
            error?: string;
            inference_ms?: number;
          };
          if (ev.message_type === "partial_transcript" && ev.text) {
            sendJson(ws, {
              type: "tentative_user_transcript",
              tentative_user_transcription_event: {
                user_transcript: ev.text,
                event_id: ++eventId,
              },
            });
          } else if (
            (ev.message_type === "committed_transcript" ||
              ev.message_type === "committed_transcript_with_timestamps") &&
            ev.text?.trim()
          ) {
            usedLiveProvider = true;
            void processUserTextTurn(
              ev.text.trim(),
              "voxforge-stt",
              typeof ev.inference_ms === "number" ? ev.inference_ms : undefined,
            );
          } else if (
            ev.message_type === "auth_error" ||
            ev.message_type === "error"
          ) {
            logger.warn("voxforge_stt_ws_error", { error: ev.error });
            sttWsReady = false;
            if (executionMode === "live") {
              emitWsError(
                ws,
                new ProviderUpstreamError(
                  ev.error || "voxforge-stt WebSocket error",
                  "voxforge-stt",
                  502,
                ),
              );
            }
          }
        } catch {
          // ignore malformed frame
        }
      });
      sttWs.on("close", () => {
        sttWsReady = false;
        sttWs = null;
      });
      sttWs.on("error", () => {
        sttWsReady = false;
      });
    } catch {
      sttWsReady = false;
    }
  };

  initRealtimeStt();

  sendJson(ws, {
    type: "conversation_initiation_metadata",
    conversation_initiation_metadata_event: {
      conversation_id: conversationId,
      agent_output_audio_format: "pcm_16000",
      user_input_audio_format: "pcm_16000",
      residency: ctx.residency,
      zero_retention: ctx.zeroRetentionMode,
      execution_mode: executionMode,
    },
  });

  // Ping heartbeat for client RTT latency measurement
  const pingInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      sendJson(ws, {
        type: "ping",
        ping_event: { event_id: ++eventId, ping_ms: 18 },
      });
    }
  }, 15_000);

  async function persistTurn(
    role: "user" | "agent" | "tool" | "system",
    content: string,
    extra?: {
      interrupted?: boolean;
      toolName?: string;
      toolCallId?: string;
      toolPayloadJson?: string;
      toolResultJson?: string;
      latencyMs?: number;
    },
  ) {
    if (!conversation) return;
    await prisma.conversationTurn.create({
      data: {
        conversationId: conversation.id,
        turnIndex: ++turnIndex,
        role,
        content,
        interrupted: extra?.interrupted ?? false,
        toolName: extra?.toolName,
        toolCallId: extra?.toolCallId,
        toolPayloadJson: extra?.toolPayloadJson,
        toolResultJson: extra?.toolResultJson,
        latencyMs: extra?.latencyMs,
      },
    });
  }

  async function streamAgentReplyAudio(
    text: string,
    signal: AbortSignal,
    options?: {
      responseId?: string;
      skipTextEvents?: boolean;
      turnStartedAt?: number;
      sttProvider?: string;
      sttLatencyMs?: number;
      llmProvider?: string;
      llmFirstTokenMs?: number;
      llmTotalMs?: number;
      toolLatencyMs?: number;
    },
  ) {
    isAgentSpeaking = true;
    const responseId = options?.responseId ?? `resp_${Date.now()}`;
    if (!options?.skipTextEvents) {
      sendJson(ws, {
        type: "agent_chat_response_part",
        text_response_part: { type: "start", text: "", event_id: ++eventId, response_id: responseId },
      });
      sendJson(ws, {
        type: "agent_chat_response_part",
        text_response_part: { type: "delta", text, event_id: eventId, response_id: responseId },
      });
      sendJson(ws, {
        type: "agent_chat_response_part",
        text_response_part: { type: "stop", text: "", event_id: eventId, response_id: responseId },
      });
      sendJson(ws, {
        type: "agent_response",
        agent_response_event: {
          agent_response: text,
          event_id: eventId,
          response_id: responseId,
          ...(options?.turnStartedAt
            ? { latency_ms: Date.now() - options.turnStartedAt }
            : {}),
        },
      });
    }

    let firstChunkSent = false;
    const ttsStart = Date.now();
    let lastProvider = executionMode === "demo" ? "demo" : "voxforge-tts";
    let lastIsDemo = executionMode === "demo";

    try {
      for await (const frame of streamSpeechPcm16(
        {
          text,
          voiceId: ctx.agent.voiceId || "voice_anika_in",
          externalVoiceId: ctx.voiceExternalId,
          modelId: ctx.agent.ttsModelId,
          outputFormat: "pcm_16000",
          voiceSettings: {
            stability: 0.55,
            similarity_boost: 0.75,
            style: 0,
            speed: 1,
            use_speaker_boost: true,
          },
          residency: ctx.residency,
          mode: executionMode,
          preferredProvider:
            ctx.agent.ttsProvider === "demo" ? "demo" : "voxforge-tts",
        },
        signal,
      )) {
        if (signal.aborted || ws.readyState !== WebSocket.OPEN) break;
        lastProvider = frame.provider;
        lastIsDemo = frame.isDemo;
        if (!frame.isDemo) usedLiveProvider = true;

        const chunkSize = 8000; // 250ms @ 16kHz PCM16
        for (let offset = 0; offset < frame.pcmChunk.length; offset += chunkSize) {
          if (signal.aborted || ws.readyState !== WebSocket.OPEN) break;
          const slice = frame.pcmChunk.subarray(offset, offset + chunkSize);
          if (!firstChunkSent) {
            firstChunkSent = true;
            const ttsFirstAudioMs = Date.now() - ttsStart;
            if (options?.turnStartedAt) {
              const totalWithStt =
                Date.now() - options.turnStartedAt + (options.sttLatencyMs ?? 0);
              sendJson(ws, {
                type: "latency_metrics",
                latency_metrics_event: {
                  ttfa_ms: totalWithStt,
                  turn_latency_ms: totalWithStt,
                  tts_first_audio_ms: ttsFirstAudioMs,
                  llm_first_token_ms: options.llmFirstTokenMs,
                  llm_total_ms: options.llmTotalMs,
                  tool_latency_ms: options.toolLatencyMs,
                  stt_latency_ms: options.sttLatencyMs,
                  tts_provider: frame.provider,
                  llm_provider: options.llmProvider,
                  stt_provider: options.sttProvider,
                  is_demo: frame.isDemo,
                },
              });
            }
          }
          sendJson(ws, {
            type: "audio",
            audio_event: {
              audio_base_64: slice.toString("base64"),
              event_id: ++eventId,
              provider: frame.provider,
              is_demo: frame.isDemo,
            },
          });
        }
      }

      if (!signal.aborted) {
        await recordUsage({
          workspaceId: ctx.agent.workspaceId,
          category: "tts_chars",
          units: text.length,
          provider: lastProvider,
          isDemo: lastIsDemo,
          resourceId: ctx.agent.id,
        }).catch(() => {});
      }
    } catch (err) {
      if (!signal.aborted) {
        emitWsError(ws, err, "Speech synthesis failed");
      }
    } finally {
      isAgentSpeaking = false;
    }
  }

  // Greet with firstMessage
  if (ctx.agent.firstMessage) {
    const abort = new AbortController();
    currentTurnAbort = abort;
    history.push({ role: "assistant", content: ctx.agent.firstMessage });
    await persistTurn("agent", ctx.agent.firstMessage);
    void streamAgentReplyAudio(ctx.agent.firstMessage, abort.signal).catch(
      (err) => emitWsError(ws, err, "Initial greeting audio failed"),
    );
  }

  function triggerInterruption(reason: string) {
    if (currentTurnAbort) {
      currentTurnAbort.abort();
      currentTurnAbort = null;
    }
    isAgentSpeaking = false;
    interruptionCount += 1;
    const interruptEventId = ++eventId;
    sendJson(ws, {
      type: "interruption",
      interruption_event: { event_id: interruptEventId, reason },
    });
  }

  async function processUserTextTurn(
    userText: string,
    sttProvider = "text",
    sttLatencyMs?: number,
  ) {
    const clean = userText.trim();
    if (!clean) return;
    const turnStartedAt = Date.now();

    if (currentTurnAbort) {
      currentTurnAbort.abort();
    }
    const abort = new AbortController();
    currentTurnAbort = abort;

    const uEventId = ++eventId;
    sendJson(ws, {
      type: "user_transcript",
      user_transcription_event: { user_transcript: clean, event_id: uEventId },
    });

    const contextAppendix = Array.from(contextualUpdates.values()).join("\n");
    const runtimeHistory: LLMMessage[] = [
      ...history,
      ...(contextAppendix
        ? [{ role: "system" as const, content: `Live Context:\n${contextAppendix}` }]
        : []),
    ];

    history.push({ role: "user", content: clean });
    await persistTurn("user", clean);

    const responseId = `resp_${Date.now()}`;
    sendJson(ws, {
      type: "agent_chat_response_part",
      text_response_part: { type: "start", text: "", event_id: ++eventId, response_id: responseId },
    });

    let streamedText = false;
    let firstTokenAt: number | null = null;
    let firstTtsEnqueueAt: number | null = null;
    let firstAudioSentAt: number | null = null;

    // Incremental FIFO LLM -> TTS streaming queue
    const ttsQueue: string[] = [];
    let llmFinished = false;
    let ttsWakeResolve: (() => void) | null = null;
    const wakeTtsWorker = () => {
      if (ttsWakeResolve) {
        const fn = ttsWakeResolve;
        ttsWakeResolve = null;
        fn();
      }
    };

    const enqueueTtsSegment = (rawSeg: string) => {
      const seg = rawSeg.trim();
      if (!seg || abort.signal.aborted) return;
      if (firstTtsEnqueueAt === null) firstTtsEnqueueAt = Date.now();
      ttsQueue.push(seg);
      wakeTtsWorker();
    };

    const drainTtsQueue = async () => {
      isAgentSpeaking = true;
      let lastProvider: "voxforge-tts" | "demo" =
        executionMode === "demo" ? "demo" : "voxforge-tts";
      let lastIsDemo = executionMode === "demo";
      let spokenChars = 0;

      try {
        while (!abort.signal.aborted) {
          if (ttsQueue.length === 0) {
            if (llmFinished) break;
            await new Promise<void>((res) => {
              ttsWakeResolve = res;
            });
            continue;
          }

          const segment = ttsQueue.shift()!;
          spokenChars += segment.length;
          const segStart = Date.now();

          for await (const frame of streamSpeechPcm16(
            {
              text: segment,
              voiceId: ctx.agent.voiceId || "voice_anika_in",
              externalVoiceId: ctx.voiceExternalId,
              modelId: ctx.agent.ttsModelId,
              outputFormat: "pcm_16000",
              voiceSettings: {
                stability: 0.55,
                similarity_boost: 0.75,
                style: 0,
                speed: 1,
                use_speaker_boost: true,
              },
              residency: ctx.residency,
              mode: executionMode,
              preferredProvider:
                ctx.agent.ttsProvider === "demo" ? "demo" : "voxforge-tts",
            },
            abort.signal,
          )) {
            if (abort.signal.aborted || ws.readyState !== WebSocket.OPEN) break;
            lastProvider = frame.provider;
            lastIsDemo = frame.isDemo;
            if (!frame.isDemo) usedLiveProvider = true;

            const chunkSize = 8000; // 250ms @ 16kHz PCM16
            for (let offset = 0; offset < frame.pcmChunk.length; offset += chunkSize) {
              if (abort.signal.aborted || ws.readyState !== WebSocket.OPEN) break;
              const slice = frame.pcmChunk.subarray(offset, offset + chunkSize);
              if (firstAudioSentAt === null) {
                firstAudioSentAt = Date.now();
                const ttfaMs = firstAudioSentAt - turnStartedAt + (sttLatencyMs ?? 0);
                sendJson(ws, {
                  type: "latency_metrics",
                  latency_metrics_event: {
                    ttfa_ms: ttfaMs,
                    turn_latency_ms: ttfaMs,
                    tts_first_audio_ms: firstAudioSentAt - segStart,
                    tts_queue_start_ms:
                      firstTtsEnqueueAt !== null ? firstTtsEnqueueAt - turnStartedAt : undefined,
                    llm_first_token_ms:
                      firstTokenAt !== null ? firstTokenAt - turnStartedAt : undefined,
                    stt_latency_ms: sttLatencyMs,
                    tts_provider: frame.provider,
                    llm_provider:
                      executionMode === "demo" || ctx.agent.llmProvider === "demo"
                        ? "demo"
                        : "voxforge-llm",
                    stt_provider: sttProvider,
                    is_demo: frame.isDemo,
                    incremental_streaming: true,
                  },
                });
              }
              sendJson(ws, {
                type: "audio",
                audio_event: {
                  audio_base_64: slice.toString("base64"),
                  event_id: ++eventId,
                  provider: frame.provider,
                  is_demo: frame.isDemo,
                },
              });
            }
          }
        }

        if (!abort.signal.aborted && spokenChars > 0) {
          await recordUsage({
            workspaceId: ctx.agent.workspaceId,
            category: "tts_chars",
            units: spokenChars,
            provider: lastProvider,
            isDemo: lastIsDemo,
            resourceId: ctx.agent.id,
          }).catch(() => {});
        }
      } catch (err) {
        if (!abort.signal.aborted) {
          emitWsError(ws, err, "Incremental speech synthesis failed");
        }
      } finally {
        isAgentSpeaking = false;
      }
    };

    const ttsDrainPromise = drainTtsQueue();
    abort.signal.addEventListener(
      "abort",
      () => {
        ttsQueue.length = 0;
        llmFinished = true;
        wakeTtsWorker();
      },
      { once: true },
    );
    let ttsTextBuffer = "";

    const flushReadySpeechSegments = () => {
      // Split at sentence endings first; if long clause (>=5 words / >=32 chars) splits at comma/colon, stream immediately
      while (true) {
        const sentMatch = ttsTextBuffer.match(/^(.*?[.!?;])(?:\s+|$)([\s\S]*)$/);
        if (sentMatch && sentMatch[1].trim().length >= 2) {
          enqueueTtsSegment(sentMatch[1]);
          ttsTextBuffer = sentMatch[2];
          continue;
        }
        const clauseMatch = ttsTextBuffer.match(/^(.*?[,:\u2014])(?:\s+)([\s\S]*)$/);
        if (
          clauseMatch &&
          (clauseMatch[1].trim().split(/\s+/).length >= 5 || clauseMatch[1].trim().length >= 32)
        ) {
          enqueueTtsSegment(clauseMatch[1]);
          ttsTextBuffer = clauseMatch[2];
          continue;
        }
        break;
      }
    };

    let turnResult: Awaited<ReturnType<typeof runOrchestratedTurn>>;
    try {
      turnResult = await runOrchestratedTurn({
        ctx,
        history: runtimeHistory,
        userText: clean,
        dynamicVariables,
        withAudio: false,
        mode: executionMode,
        abortSignal: abort.signal,
        onTokenDelta: (delta) => {
          if (abort.signal.aborted) return;
          if (firstTokenAt === null) firstTokenAt = Date.now();
          streamedText = true;
          ttsTextBuffer += delta;
          flushReadySpeechSegments();
          sendJson(ws, {
            type: "agent_chat_response_part",
            text_response_part: {
              type: "delta",
              text: delta,
              event_id: eventId,
              response_id: responseId,
            },
          });
        },
        clientToolBridge: async (toolName, toolCallId, args) => {
          sendJson(ws, {
            type: "client_tool_call",
            client_tool_call: {
              tool_name: toolName,
              tool_call_id: toolCallId,
              parameters: args,
              event_id: ++eventId,
            },
          });
          return new Promise((resolve) => {
            const timer = setTimeout(() => {
              pendingClientTools.delete(toolCallId);
              resolve({
                result: `Client tool "${toolName}" timed out after 8s.`,
                isError: true,
              });
            }, 8000);
            pendingClientTools.set(toolCallId, { resolve, timer });
          });
        },
      });
    } catch (err) {
      ttsQueue.length = 0;
      llmFinished = true;
      wakeTtsWorker();
      await ttsDrainPromise.catch(() => {});
      if (!abort.signal.aborted) {
        emitWsError(ws, err, "LLM turn execution failed");
      }
      return;
    }

    if (abort.signal.aborted) {
      ttsQueue.length = 0;
      llmFinished = true;
      wakeTtsWorker();
      await ttsDrainPromise.catch(() => {});
      return;
    }
    if (turnResult.providerMode === "live") usedLiveProvider = true;

    if (!streamedText) {
      sendJson(ws, {
        type: "agent_chat_response_part",
        text_response_part: {
          type: "delta",
          text: turnResult.replyText,
          event_id: eventId,
          response_id: responseId,
        },
      });
      enqueueTtsSegment(turnResult.replyText);
    } else if (ttsTextBuffer.trim()) {
      enqueueTtsSegment(ttsTextBuffer.trim());
    }
    llmFinished = true;
    wakeTtsWorker();

    sendJson(ws, {
      type: "agent_chat_response_part",
      text_response_part: { type: "stop", text: "", event_id: eventId, response_id: responseId },
    });
    sendJson(ws, {
      type: "agent_response",
      agent_response_event: {
        agent_response: turnResult.replyText,
        event_id: eventId,
        response_id: responseId,
        latency_ms: turnResult.latencyMs,
      },
    });

    for (const tc of turnResult.toolTrace) {
      sendJson(ws, {
        type: "agent_tool_response",
        agent_tool_response: {
          tool_name: tc.toolName,
          tool_call_id: tc.toolCallId,
          is_error: tc.isError,
          result: tc.result,
        },
      });
      await persistTurn("tool", tc.result, {
        toolName: tc.toolName,
        toolCallId: tc.toolCallId,
        toolResultJson: tc.result,
      });
    }

    if (turnResult.guardrail?.blocked) {
      sendJson(ws, {
        type: "guardrail_triggered",
        guardrail_event: turnResult.guardrail,
      });
      if (conversation) {
        await prisma.conversation.update({
          where: { id: conversation.id },
          data: {
            guardrailTriggered: true,
            status: turnResult.sessionEnded ? "guardrail_terminated" : "active",
          },
        });
      }
    }

    history.push({ role: "assistant", content: turnResult.replyText });
    await persistTurn("agent", turnResult.replyText, {
      latencyMs: turnResult.latencyMs,
    });

    await ttsDrainPromise;

    if (turnResult.sessionEnded) {
      if (conversation) {
        await prisma.conversation.update({
          where: { id: conversation.id },
          data: {
            status: turnResult.transferredTo ? "transferred" : "ended",
            endedAt: new Date(),
            durationSecs: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
            interruptionCount,
            callSuccessful: !turnResult.guardrail?.blocked,
          },
        });
      }
      ws.close(1000, "Agent ended session");
    }
  }

  async function flushSpeechBuffer() {
    if (isFlushing || audioChunks.length === 0) return;
    isFlushing = true;
    try {
      const combined = Buffer.concat(audioChunks);
      audioChunks = [];
      bufferedBytes = 0;
      speechActive = false;
      if (combined.length < 3200) return; // <100ms ignored

      const samples = new Int16Array(
        combined.buffer,
        combined.byteOffset,
        Math.floor(combined.byteLength / 2),
      );
      const wav = encodePcm16ToWav(samples, 16000);
      const sttStartedAt = Date.now();
      const stt = await transcribeAudio({
        audioBuffer: wav,
        fileName: "ws-utterance.wav",
        mimeType: "audio/wav",
        languageCode: ctx.agent.language || undefined,
        residency: ctx.residency,
        mode: executionMode,
        preferredProvider:
          executionMode === "demo" || ctx.agent.asrProvider === "browser_demo"
            ? "demo"
            : "voxforge-stt",
      });
      const sttLatencyMs = Date.now() - sttStartedAt;

      if (!stt.isDemo) usedLiveProvider = true;

      await recordUsage({
        workspaceId: ctx.agent.workspaceId,
        category: "stt_seconds",
        units: Math.max(1, Math.round(stt.durationMs / 1000)),
        provider: stt.provider,
        isDemo: stt.isDemo,
        resourceId: ctx.agent.id,
      });

      if (stt.text && !stt.isDemo) {
        await processUserTextTurn(stt.text, stt.provider, sttLatencyMs);
      } else if (stt.isDemo) {
        sendJson(ws, {
          type: "tentative_user_transcript",
          tentative_user_transcription_event: {
            user_transcript:
              "[Demo Mode mic captured — enable Browser Demo Dictation or type below; switch to Live Mode with self-hosted voxforge-stt for local Faster-Whisper transcription]",
            event_id: ++eventId,
          },
        });
      }
    } catch (err) {
      emitWsError(ws, err, "Speech recognition failed");
    } finally {
      isFlushing = false;
    }
  }

  ws.on("message", async (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as Record<string, unknown>;

      if (typeof msg.user_audio_chunk === "string") {
        const chunk = Buffer.from(msg.user_audio_chunk, "base64");
        const rms = computePcm16Rms(chunk);
        sendJson(ws, {
          type: "vad_score",
          vad_score_event: { vad_score: Number(Math.min(1, rms * 8).toFixed(3)) },
        });

        // Require sustained speech (rms > 0.065 for >=2 consecutive 200ms frames) to avoid transient noise/echo killing TTS
        if (isAgentSpeaking && ctx.agent.interruptionEnabled) {
          if (rms > 0.065) {
            bargeInFrames += 1;
            if (bargeInFrames >= 2) {
              bargeInFrames = 0;
              triggerInterruption("user_barge_in");
            }
          } else {
            bargeInFrames = 0;
          }
        } else {
          bargeInFrames = 0;
        }

        if (sttWsReady && sttWs?.readyState === WebSocket.OPEN) {
          sttWs.send(
            JSON.stringify({
              message_type: "input_audio_chunk",
              audio_base_64: msg.user_audio_chunk,
              commit: false,
              sample_rate: 16000,
              language_code: ctx.agent.language || undefined,
            }),
          );
          if (rms > 0.025) {
            speechActive = true;
            lastSpeechAt = Date.now();
          } else if (speechActive && Date.now() - lastSpeechAt > 650) {
            speechActive = false;
            sttWs.send(
              JSON.stringify({
                message_type: "input_audio_chunk",
                audio_base_64: "",
                commit: true,
                sample_rate: 16000,
              }),
            );
          }
          return;
        }

        if (rms > 0.025) {
          speechActive = true;
          lastSpeechAt = Date.now();
          audioChunks.push(chunk);
          bufferedBytes += chunk.length;
        } else if (speechActive) {
          audioChunks.push(chunk);
          bufferedBytes += chunk.length;
          if (Date.now() - lastSpeechAt > 650 || bufferedBytes >= MAX_UTTERANCE_BYTES) {
            if (sttWsReady && sttWs?.readyState === WebSocket.OPEN) {
              sttWs.send(
                JSON.stringify({
                  message_type: "input_audio_chunk",
                  audio_base_64: "",
                  commit: true,
                  sample_rate: 16000,
                }),
              );
              audioChunks = [];
              bufferedBytes = 0;
              speechActive = false;
            } else {
              await flushSpeechBuffer();
            }
          }
        }
        return;
      }

      switch (msg.type) {
        case "conversation_initiation_client_data":
          if (
            msg.dynamic_variables &&
            typeof msg.dynamic_variables === "object"
          ) {
            dynamicVariables = msg.dynamic_variables as Record<string, string>;
          }
          if (
            !tokenPayload.mode &&
            (msg.mode === "live" || msg.mode === "demo" || msg.mode === "auto")
          ) {
            executionMode = msg.mode;
            if (executionMode === "demo" && sttWs) {
              sttWs.close();
              sttWs = null;
              sttWsReady = false;
            }
          }
          break;
        case "user_audio_commit":
          if (sttWsReady && sttWs?.readyState === WebSocket.OPEN) {
            sttWs.send(
              JSON.stringify({
                message_type: "input_audio_chunk",
                audio_base_64: "",
                commit: true,
                sample_rate: 16000,
              }),
            );
          } else {
            await flushSpeechBuffer();
          }
          break;
        case "user_message":
          if (typeof msg.text === "string") {
            if (isAgentSpeaking) triggerInterruption("user_text_interrupt");
            await processUserTextTurn(msg.text, "text");
          }
          break;
        case "interrupt":
          triggerInterruption("client_interrupt");
          break;
        case "contextual_update":
          if (typeof msg.text === "string") {
            const key =
              typeof msg.context_id === "string" ? msg.context_id : "default";
            contextualUpdates.set(key, msg.text);
          }
          break;
        case "client_tool_result": {
          const toolCallId = String(msg.tool_call_id ?? "");
          const pending = pendingClientTools.get(toolCallId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingClientTools.delete(toolCallId);
            pending.resolve({
              result: String(msg.result ?? ""),
              isError: Boolean(msg.is_error),
            });
          }
          break;
        }
        case "pong":
          break;
      }
    } catch (err) {
      logger.warn("ws_agent_message_error", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  ws.on("close", async () => {
    clearInterval(pingInterval);
    if (sttWs) {
      try {
        sttWs.close();
      } catch {
        // ignore
      }
      sttWs = null;
    }
    if (currentTurnAbort) currentTurnAbort.abort();
    for (const [, p] of pendingClientTools) {
      clearTimeout(p.timer);
    }
    pendingClientTools.clear();

    const durationSecs = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    await recordUsage({
      workspaceId: ctx.agent.workspaceId,
      category: "agent_minutes",
      units: Math.max(1, Math.ceil(durationSecs / 60)),
      provider: ctx.agent.llmProvider,
      isDemo: !usedLiveProvider,
      resourceId: ctx.agent.id,
    });

    if (conversation) {
      await prisma.conversation
        .updateMany({
          where: { id: conversation.id, status: "active" },
          data: {
            status: "ended",
            endedAt: new Date(),
            durationSecs,
            interruptionCount,
            callSuccessful: true,
          },
        })
        .catch(() => {});
    }
  });
}

async function handleSttWebSocket(ws: WebSocket, reqUrl: URL): Promise<void> {
  const token = reqUrl.searchParams.get("token")?.trim() || "";
  const verified = token ? verifyEphemeralToken(token) : null;
  if (!verified || verified.scope !== "stt_ws") {
    sendJson(ws, { message_type: "auth_error", error: "Invalid STT token" });
    ws.close(1008, "Unauthorized");
    return;
  }

  const rawMode = reqUrl.searchParams.get("mode")?.trim();
  const mode: ExecutionMode =
    verified.mode ??
    (rawMode === "live" || rawMode === "demo" ? rawMode : "auto");

  let upstreamSttWs: WebSocket | null = null;
  let upstreamSttReady = false;

  if (mode !== "demo") {
    try {
      const { url: sttWsUrl, headers: sttHeaders } = buildVoxForgeSttWsUrl({});
      upstreamSttWs = new WebSocket(sttWsUrl, { headers: sttHeaders });
      upstreamSttWs.on("open", () => {
        upstreamSttReady = true;
      });
      upstreamSttWs.on("message", (raw) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(raw.toString());
        }
      });
      upstreamSttWs.on("close", () => {
        upstreamSttReady = false;
      });
      upstreamSttWs.on("error", () => {
        upstreamSttReady = false;
      });
    } catch {
      upstreamSttReady = false;
    }
  }

  sendJson(ws, {
    message_type: "session_started",
    session_id: `stt_${Date.now().toString(36)}`,
    config: {
      sample_rate: 16000,
      audio_format: "pcm_16000",
      commit_strategy: "vad",
      include_timestamps: true,
      mode,
    },
  });

  let buffers: Buffer[] = [];
  ws.on("message", async (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        message_type?: string;
        audio_base_64?: string;
        commit?: boolean;
        sample_rate?: number;
      };
      if (msg.message_type !== "input_audio_chunk") return;

      if (upstreamSttReady && upstreamSttWs?.readyState === WebSocket.OPEN) {
        upstreamSttWs.send(raw.toString());
        return;
      }

      if (msg.audio_base_64) {
        buffers.push(Buffer.from(msg.audio_base_64, "base64"));
      }
      if (msg.commit && buffers.length > 0) {
        const pcm = Buffer.concat(buffers);
        buffers = [];
        const samples = new Int16Array(
          pcm.buffer,
          pcm.byteOffset,
          Math.floor(pcm.byteLength / 2),
        );
        const wav = encodePcm16ToWav(samples, msg.sample_rate || 16000);
        const res = await transcribeAudio({
          audioBuffer: wav,
          fileName: "live-stt.wav",
          mimeType: "audio/wav",
          diarize: true,
          mode,
        });
        sendJson(ws, {
          message_type: "committed_transcript_with_timestamps",
          text: res.text,
          language_code: res.languageCode,
          words: res.words,
          is_demo: res.isDemo,
        });
      }
    } catch (err) {
      emitWsError(ws, err, "STT processing failed");
    }
  });

  ws.on("close", () => {
    if (upstreamSttWs) {
      try {
        upstreamSttWs.close();
      } catch {
        // ignore
      }
      upstreamSttWs = null;
    }
  });
}

export function attachWebSocketGateway(
  server: { on: (event: "upgrade", cb: (req: IncomingMessage, socket: Duplex, head: Buffer) => void) => void },
): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const reqUrl = new URL(
      request.url || "/",
      `http://${request.headers.host || "localhost"}`,
    );

    if (reqUrl.pathname === "/ws/agent" || reqUrl.pathname === "/ws/stt") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        if (reqUrl.pathname === "/ws/agent") {
          void handleAgentWebSocket(ws, reqUrl);
        } else {
          void handleSttWebSocket(ws, reqUrl);
        }
      });
      return;
    }
    // Let Next.js HMR upgrade requests pass through in dev mode
  });
}
