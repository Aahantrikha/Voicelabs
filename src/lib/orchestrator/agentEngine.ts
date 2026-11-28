import { prisma } from "../prisma";
import { generateAgentTurn } from "../providers/llm";
import { synthesizeSpeech } from "../providers/tts";
import type { ExecutionMode, LLMMessage, LLMToolSpec } from "../providers/types";
import { recordUsage } from "../usage";
import {
  evaluateInputGuardrails,
  evaluateOutputGuardrails,
  parseGuardrailsConfig,
  type GuardrailDecision,
} from "./guardrails";
import { retrieveRelevantChunks } from "./knowledge";
import {
  executeServerOrSystemTool,
  type AgentToolRecord,
  type ToolExecutionOutcome,
} from "./tools";

export interface AgentRuntimeContext {
  agent: {
    id: string;
    workspaceId: string;
    name: string;
    language?: string;
    firstMessage: string;
    systemPrompt: string;
    llmProvider: string;
    llmModel: string;
    temperature: number;
    maxTokens: number;
    ttsProvider: string;
    ttsModelId: string;
    voiceId: string | null;
    asrProvider: string;
    asrQuality: string;
    turnTimeoutSecs: number;
    maxDurationSecs: number;
    interruptionEnabled: boolean;
    guardrailsJson: string;
    dynamicVariablesJson: string;
  };
  voiceExternalId?: string | null;
  residency: string;
  zeroRetentionMode: boolean;
  tools: AgentToolRecord[];
  documents: Array<{
    name: string;
    usageMode: string;
    contentText: string;
    chunks: Array<{ content: string; keywordsJson: string }>;
  }>;
}

export async function loadAgentRuntimeContext(
  agentId: string,
): Promise<AgentRuntimeContext | null> {
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    include: {
      workspace: true,
      voice: true,
      toolLinks: { where: { enabled: true }, include: { tool: true } },
      knowledgeLinks: {
        include: { document: { include: { chunks: true } } },
      },
    },
  });
  if (!agent) return null;

  return {
    agent,
    voiceExternalId: agent.voice?.externalVoiceId,
    residency: agent.workspace.residency,
    zeroRetentionMode: agent.workspace.zeroRetentionMode,
    tools: agent.toolLinks.map((l) => l.tool),
    documents: agent.knowledgeLinks.map((l) => l.document),
  };
}

export interface TurnExecutionResult {
  replyText: string;
  audioBase64?: string;
  audioFormat?: string;
  durationMs?: number;
  providerMode: "live" | "demo";
  llmProvider: string;
  ttsProvider: string;
  latencyMs: number;
  llmLatencyMs: number;
  llmFirstTokenMs?: number;
  toolLatencyMs: number;
  toolTrace: ToolExecutionOutcome[];
  guardrail?: GuardrailDecision;
  sessionEnded?: boolean;
  transferredTo?: string;
}

export async function runOrchestratedTurn(params: {
  ctx: AgentRuntimeContext;
  history: LLMMessage[];
  userText: string;
  dynamicVariables?: Record<string, string>;
  withAudio?: boolean;
  skipUsage?: boolean;
  mode?: ExecutionMode;
  onTokenDelta?: (delta: string) => void;
  abortSignal?: AbortSignal;
  clientToolBridge?: (
    toolName: string,
    toolCallId: string,
    args: Record<string, unknown>,
  ) => Promise<{ result: string; isError: boolean }>;
}): Promise<TurnExecutionResult> {
  const started = Date.now();
  const { ctx, history, userText, withAudio = false } = params;
  const mode: ExecutionMode = params.mode ?? "auto";
  const guardrails = parseGuardrailsConfig(ctx.agent.guardrailsJson);

  let defaultVars: Record<string, string> = {};
  try {
    defaultVars = JSON.parse(ctx.agent.dynamicVariablesJson) as Record<string, string>;
  } catch {
    defaultVars = {};
  }
  const mergedVars = { ...defaultVars, ...(params.dynamicVariables ?? {}) };

  // 1. Input Guardrail Check
  const inputDecision = evaluateInputGuardrails(userText, guardrails);
  if (inputDecision.blocked) {
    const safeReply =
      inputDecision.safeFallbackMessage ||
      "I cannot process that request due to safety guardrails.";
    const audio = withAudio
      ? await synthesizeSpeech({
          text: safeReply,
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
          mode,
          preferredProvider:
            ctx.agent.ttsProvider === "demo" ? "demo" : "voxforge-tts",
        })
      : undefined;

    return {
      replyText: safeReply,
      audioBase64: audio?.audioBuffer.toString("base64"),
      audioFormat: audio?.extension,
      durationMs: audio?.durationMs,
      providerMode: audio && !audio.isDemo ? "live" : "demo",
      llmProvider: "guardrail",
      ttsProvider: audio?.provider ?? "none",
      latencyMs: Date.now() - started,
      llmLatencyMs: 0,
      toolLatencyMs: 0,
      toolTrace: [],
      guardrail: inputDecision,
      sessionEnded: inputDecision.triggerAction === "end_call",
    };
  }

  // 2. Knowledge Base Retrieval
  const kbContext = retrieveRelevantChunks(userText, ctx.documents, 4);

  // 3. Build LLM tool specs & message sequence
  const toolSpecs: LLMToolSpec[] = ctx.tools.map((t) => {
    let schema: Record<string, unknown> = { type: "object", properties: {} };
    try {
      schema = JSON.parse(t.parametersSchemaJson) as Record<string, unknown>;
    } catch {
      schema = { type: "object", properties: {} };
    }
    return { name: t.name, description: t.description, parameters: schema };
  });

  const messages: LLMMessage[] = [
    { role: "system", content: ctx.agent.systemPrompt },
    ...history,
    { role: "user", content: userText },
  ];

  const toolTrace: ToolExecutionOutcome[] = [];
  let sessionEnded = false;
  let transferredTo: string | undefined;
  let finalReply = "";
  let llmProvider = "demo";
  let llmIsDemo = true;
  let totalTokens = 0;
  let llmFirstTokenMs: number | undefined;
  let toolLatencyMs = 0;
  const llmStart = Date.now();

  // 4. LLM + Tool Execution Loop (max 3 hops)
  for (let hop = 0; hop < 3; hop++) {
    if (params.abortSignal?.aborted) break;

    const llmRes = await generateAgentTurn({
      messages,
      model: ctx.agent.llmModel,
      temperature: ctx.agent.temperature,
      maxTokens: ctx.agent.maxTokens,
      tools: toolSpecs,
      providerPreference: ctx.agent.llmProvider,
      mode,
      knowledgeContext: kbContext,
      dynamicVariables: mergedVars,
      onTokenDelta: params.onTokenDelta
        ? (delta) => {
            if (llmFirstTokenMs === undefined) {
              llmFirstTokenMs = Date.now() - llmStart;
            }
            params.onTokenDelta?.(delta);
          }
        : undefined,
      abortSignal: params.abortSignal,
    });

    llmProvider = llmRes.provider;
    llmIsDemo = llmRes.isDemo;
    totalTokens += llmRes.tokensUsed;

    if (llmRes.toolCalls.length === 0) {
      finalReply = llmRes.text;
      break;
    }

    // Preserve assistant tool_calls message prior to tool outputs (OpenAI-compatible format)
    messages.push({
      role: "assistant",
      content: llmRes.text || "",
      toolCalls: llmRes.toolCalls,
    });

    const toolBatchStart = Date.now();
    for (const tc of llmRes.toolCalls) {
      const def = ctx.tools.find((t) => t.name === tc.name);
      let outcome: ToolExecutionOutcome;

      if (!def) {
        outcome = {
          toolCallId: tc.id,
          toolName: tc.name,
          result: `Tool "${tc.name}" is not registered on this agent.`,
          isError: true,
        };
      } else if (def.type === "client" && params.clientToolBridge) {
        const bridgeRes = await params.clientToolBridge(
          def.name,
          tc.id,
          tc.arguments,
        );
        outcome = {
          toolCallId: tc.id,
          toolName: def.name,
          result: bridgeRes.result,
          isError: bridgeRes.isError,
        };
      } else {
        outcome = await executeServerOrSystemTool(def, tc.id, tc.arguments);
      }

      toolTrace.push(outcome);
      if (outcome.systemDirective?.action === "end_call") {
        sessionEnded = true;
        finalReply =
          outcome.systemDirective.message ||
          "Thank you for reaching out. Ending the call now.";
      } else if (outcome.systemDirective?.action === "transfer_to_number") {
        transferredTo = outcome.systemDirective.targetNumber;
        sessionEnded = true;
        finalReply = `I am transferring you now to a specialist at ${transferredTo}.`;
      }

      messages.push({
        role: "tool",
        name: outcome.toolName,
        toolCallId: outcome.toolCallId,
        content: outcome.result,
      });
    }
    toolLatencyMs += Date.now() - toolBatchStart;

    if (sessionEnded) break;
  }

  const llmLatencyMs = Date.now() - llmStart;
  if (llmFirstTokenMs === undefined) {
    llmFirstTokenMs = llmLatencyMs;
  }
  if (!finalReply) {
    finalReply = "I have completed that step. How else can I assist you?";
  }

  // 5. Output Guardrail Check
  const outputDecision = evaluateOutputGuardrails(finalReply, guardrails);
  if (outputDecision.blocked) {
    finalReply =
      outputDecision.safeFallbackMessage ||
      "Response blocked by policy guardrails.";
    if (outputDecision.triggerAction === "end_call") {
      sessionEnded = true;
    }
  }

  // 6. TTS Synthesis if requested
  const audio = withAudio
    ? await synthesizeSpeech({
        text: finalReply,
        voiceId: ctx.agent.voiceId || "voice_anika_in",
        externalVoiceId: ctx.voiceExternalId,
        modelId: ctx.agent.ttsModelId,
        outputFormat: "wav",
        voiceSettings: {
          stability: 0.55,
          similarity_boost: 0.75,
          style: 0,
          speed: 1,
          use_speaker_boost: true,
        },
        residency: ctx.residency,
        mode,
        preferredProvider:
          ctx.agent.ttsProvider === "demo" ? "demo" : "voxforge-tts",
      })
    : undefined;

  if (!params.skipUsage) {
    await recordUsage({
      workspaceId: ctx.agent.workspaceId,
      category: "llm_tokens",
      units: Math.max(1, totalTokens),
      provider: llmProvider,
      isDemo: llmIsDemo,
      resourceId: ctx.agent.id,
    });

    if (audio) {
      await recordUsage({
        workspaceId: ctx.agent.workspaceId,
        category: "tts_chars",
        units: finalReply.length,
        provider: audio.provider,
        isDemo: audio.isDemo,
        resourceId: ctx.agent.id,
      });
    }
  }

  return {
    replyText: finalReply,
    audioBase64: audio?.audioBuffer.toString("base64"),
    audioFormat: audio?.extension,
    durationMs: audio?.durationMs,
    providerMode: !llmIsDemo || (audio && !audio.isDemo) ? "live" : "demo",
    llmProvider,
    ttsProvider: audio?.provider ?? "none",
    latencyMs: Date.now() - started,
    llmLatencyMs,
    llmFirstTokenMs,
    toolLatencyMs,
    toolTrace,
    guardrail: outputDecision.blocked ? outputDecision : undefined,
    sessionEnded,
    transferredTo,
  };
}
