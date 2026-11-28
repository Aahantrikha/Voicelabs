import {
  getInternalServiceHeaders,
  getSelfHostedServicesConfig,
} from "../env";
import { logger } from "../logger";
import {
  ProviderConfigurationError,
  ProviderUpstreamError,
} from "./errors";
import type { LLMRequest, LLMResult, LLMToolCall } from "./types";

function interpolateVariables(
  text: string,
  vars?: Record<string, string>,
): string {
  if (!vars) return text;
  return text.replace(
    /\{\{(\w+)\}\}/g,
    (_, key: string) => vars[key] ?? `{{${key}}}`,
  );
}

function buildSystemPromptWithContext(req: LLMRequest): string {
  const systemMsgs = req.messages
    .filter((m) => m.role === "system")
    .map((m) => interpolateVariables(m.content, req.dynamicVariables));

  const kbBlock =
    req.knowledgeContext && req.knowledgeContext.length > 0
      ? `\n\n[RETRIEVED KNOWLEDGE BASE CONTEXT]\n${req.knowledgeContext
          .map((c, idx) => `(${idx + 1}) ${c}`)
          .join("\n")}`
      : "";

  return `${systemMsgs.join("\n\n")}${kbBlock}`.trim();
}

async function callSelfHostedLlm(req: LLMRequest): Promise<LLMResult> {
  const { llmUrl } = getSelfHostedServicesConfig();
  const systemPrompt = buildSystemPromptWithContext(req);
  const messages = [
    ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
    ...req.messages
      .filter((m) => m.role !== "system")
      .map((m) => {
        if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
          return {
            role: "assistant",
            content: m.content || null,
            tool_calls: m.toolCalls.map((tc) => ({
              id: tc.id,
              type: "function",
              function: {
                name: tc.name,
                arguments: JSON.stringify(tc.arguments),
              },
            })),
          };
        }
        if (m.role === "tool") {
          return {
            role: "tool",
            content: m.content,
            tool_call_id: m.toolCallId || "call_1",
          };
        }
        return { role: m.role, content: m.content };
      }),
  ];

  const tools =
    req.tools && req.tools.length > 0
      ? req.tools.map((t) => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        }))
      : undefined;

  const useStream = Boolean(req.onTokenDelta);
  let res: Response;
  try {
    res = await fetch(`${llmUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        ...getInternalServiceHeaders(),
        "Content-Type": "application/json",
      },
      signal: req.abortSignal,
      body: JSON.stringify({
        model: req.model || "qwen3-1.7b-q4_k_m",
        messages,
        temperature: req.temperature,
        max_tokens: req.maxTokens,
        stream: useStream,
        ...(tools ? { tools } : {}),
      }),
    });
  } catch (err) {
    throw new ProviderConfigurationError(
      `Self-hosted voxforge-llm service unavailable at ${llmUrl}: ${
        err instanceof Error ? err.message : String(err)
      }`,
      "voxforge-llm",
      ["VOXFORGE_LLM_URL"],
    );
  }

  if (!res.ok) {
    throw new ProviderUpstreamError(
      `voxforge-llm error (${res.status}): ${(await res.text().catch(() => "")).slice(0, 300)}`,
      "voxforge-llm",
      res.status,
    );
  }

  if (useStream && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";
    const partialToolCalls = new Map<
      number,
      { id: string; name: string; args: string }
    >();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const chunk = JSON.parse(payload) as {
            choices?: Array<{
              delta?: {
                content?: string;
                tool_calls?: Array<{
                  index: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
            }>;
          };
          const delta = chunk.choices?.[0]?.delta;
          if (delta?.content) {
            fullText += delta.content;
            req.onTokenDelta?.(delta.content);
          }
          for (const tc of delta?.tool_calls ?? []) {
            const entry = partialToolCalls.get(tc.index) ?? {
              id: tc.id || `call_${tc.index}`,
              name: "",
              args: "",
            };
            if (tc.id) entry.id = tc.id;
            if (tc.function?.name) entry.name += tc.function.name;
            if (tc.function?.arguments) entry.args += tc.function.arguments;
            partialToolCalls.set(tc.index, entry);
          }
        } catch {
          // Ignore partial frame
        }
      }
    }

    const toolCalls: LLMToolCall[] = Array.from(partialToolCalls.values()).map(
      (tc) => {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(tc.args);
        } catch {
          args = {};
        }
        return { id: tc.id, name: tc.name, arguments: args };
      },
    );

    return {
      text: fullText.trim(),
      toolCalls,
      provider: "voxforge-llm",
      isDemo: false,
      tokensUsed: Math.max(1, Math.round((fullText.length + 120) / 4)),
    };
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id: string;
          function: { name: string; arguments: string };
        }>;
      };
    }>;
    usage?: { total_tokens?: number };
  };

  const msg = data.choices?.[0]?.message;
  const toolCalls: LLMToolCall[] = (msg?.tool_calls ?? []).map((tc) => {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(tc.function.arguments);
    } catch {
      args = {};
    }
    return { id: tc.id, name: tc.function.name, arguments: args };
  });

  return {
    text: (msg?.content ?? "").trim(),
    toolCalls,
    provider: "voxforge-llm",
    isDemo: false,
    tokensUsed: data.usage?.total_tokens ?? 0,
  };
}

function runDemoLLM(req: LLMRequest): LLMResult {
  const lastMsg = [...req.messages].reverse().find((m) => m.role !== "system");
  const lastToolMsg = req.messages.findLast((m) => m.role === "tool");
  const kbSnippets = req.knowledgeContext ?? [];

  if (lastToolMsg) {
    let reply = `[Demo Mode] Tool result processed cleanly: ${lastToolMsg.content.slice(0, 180)}`;
    try {
      const parsed = JSON.parse(lastToolMsg.content) as Record<string, unknown>;
      if (parsed.order_id) {
        reply = `Order ${parsed.order_id} status is ${parsed.status ?? "Active"} (${parsed.courier ?? "Demo Logistics"}).`;
      } else if (parsed.transferredTo) {
        reply = `Transferring your call now to ${parsed.transferredTo}.`;
      }
    } catch {
      // plain text result
    }
    if (req.onTokenDelta) req.onTokenDelta(reply);
    return {
      text: reply,
      toolCalls: [],
      provider: "demo",
      isDemo: true,
      tokensUsed: 95,
    };
  }

  const userText = lastMsg?.content ?? "";
  const lower = userText.toLowerCase();
  const tools = req.tools ?? [];

  const orderMatch = userText.match(/\b(ORD[-_ ]?\d+)\b/i);
  const lookupTool = tools.find((t) =>
    t.name.toLowerCase().includes("order"),
  );
  if (orderMatch && lookupTool) {
    return {
      text: "",
      toolCalls: [
        {
          id: `call_demo_${Date.now()}`,
          name: lookupTool.name,
          arguments: { order_id: orderMatch[1].toUpperCase() },
        },
      ],
      provider: "demo",
      isDemo: true,
      tokensUsed: 42,
    };
  }

  const transferTool = tools.find((t) => t.name === "transfer_to_number");
  if (
    transferTool &&
    (lower.includes("human") ||
      lower.includes("representative") ||
      lower.includes("agent transfer") ||
      lower.includes("escalate"))
  ) {
    return {
      text: "",
      toolCalls: [
        {
          id: `call_demo_xfer_${Date.now()}`,
          name: "transfer_to_number",
          arguments: {
            target_number: "+918045689999",
            summary: userText.slice(0, 140),
          },
        },
      ],
      provider: "demo",
      isDemo: true,
      tokensUsed: 40,
    };
  }

  const endCallTool = tools.find((t) => t.name === "end_call");
  if (
    endCallTool &&
    (lower.includes("goodbye") ||
      lower.includes("bye") ||
      lower.includes("end call") ||
      lower.includes("thank you that's all"))
  ) {
    return {
      text: "",
      toolCalls: [
        {
          id: `call_demo_end_${Date.now()}`,
          name: "end_call",
          arguments: { reason: "user_completed_conversation" },
        },
      ],
      provider: "demo",
      isDemo: true,
      tokensUsed: 30,
    };
  }

  if (kbSnippets.length > 0) {
    const reply = `${kbSnippets[0].slice(0, 260)} (Demo Mode simulator)`;
    if (req.onTokenDelta) req.onTokenDelta(reply);
    return {
      text: reply,
      toolCalls: [],
      provider: "demo",
      isDemo: true,
      tokensUsed: 110,
    };
  }

  const reply = `[Demo Mode] Received: "${userText.slice(0, 120)}". Start voxforge-llm for self-hosted Qwen3-1.7B reasoning.`;
  if (req.onTokenDelta) req.onTokenDelta(reply);
  return {
    text: reply,
    toolCalls: [],
    provider: "demo",
    isDemo: true,
    tokensUsed: 70,
  };
}

export async function generateAgentTurn(req: LLMRequest): Promise<LLMResult> {
  const mode = req.mode ?? "auto";
  const pref = (req.providerPreference ?? "auto").toLowerCase();

  if (mode === "demo" || pref === "demo") {
    return runDemoLLM(req);
  }

  if (mode === "live") {
    return callSelfHostedLlm(req);
  }

  try {
    return await callSelfHostedLlm(req);
  } catch (error) {
    logger.warn("llm_self_hosted_fallback", {
      error: error instanceof Error ? error.message : String(error),
    });
    return runDemoLLM(req);
  }
}
