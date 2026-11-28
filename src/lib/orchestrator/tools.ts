import { logger } from "../logger";
import { isSafeExternalHttpUrl } from "../security";

export interface AgentToolRecord {
  id: string;
  name: string;
  description: string;
  type: string; // webhook | client | system
  method: string;
  url: string | null;
  headersJson: string;
  parametersSchemaJson: string;
  systemAction: string | null;
  timeoutMs: number;
}

export interface ToolExecutionOutcome {
  toolCallId: string;
  toolName: string;
  result: string;
  isError: boolean;
  systemDirective?: {
    action: "end_call" | "transfer_to_number" | "update_state";
    reason?: string;
    message?: string;
    targetNumber?: string;
    summary?: string;
  };
}

function isSafeWebhookUrl(rawUrl: string): boolean {
  return isSafeExternalHttpUrl(rawUrl);
}

export async function executeServerOrSystemTool(
  tool: AgentToolRecord,
  toolCallId: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutcome> {
  if (tool.type === "system") {
    const action = (tool.systemAction || tool.name) as
      | "end_call"
      | "transfer_to_number"
      | "update_state";

    if (action === "end_call") {
      return {
        toolCallId,
        toolName: tool.name,
        result: JSON.stringify({
          status: "ended",
          reason: args.reason ?? "Conversation concluded",
        }),
        isError: false,
        systemDirective: {
          action: "end_call",
          reason: String(args.reason ?? "Conversation concluded"),
          message: args.message ? String(args.message) : undefined,
        },
      };
    }

    if (action === "transfer_to_number") {
      return {
        toolCallId,
        toolName: tool.name,
        result: JSON.stringify({
          status: "transferred",
          target_number: args.target_number ?? "+918045689999",
          summary: args.summary ?? "Escalated to human specialist",
        }),
        isError: false,
        systemDirective: {
          action: "transfer_to_number",
          targetNumber: String(args.target_number ?? "+918045689999"),
          summary: String(args.summary ?? "Escalated to human specialist"),
        },
      };
    }

    return {
      toolCallId,
      toolName: tool.name,
      result: JSON.stringify({ status: "state_updated", args }),
      isError: false,
      systemDirective: { action: "update_state" },
    };
  }

  if (tool.type === "webhook") {
    if (!tool.url || !isSafeWebhookUrl(tool.url)) {
      return {
        toolCallId,
        toolName: tool.name,
        result: "Webhook URL is missing or blocked by SSRF policy.",
        isError: true,
      };
    }

    let headers: Record<string, string> = { "Content-Type": "application/json" };
    try {
      headers = { ...headers, ...(JSON.parse(tool.headersJson) as Record<string, string>) };
    } catch {
      // Keep default headers
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), tool.timeoutMs || 8000);
    try {
      const method = (tool.method || "POST").toUpperCase();
      let targetUrl = tool.url;
      let body: string | undefined;
      if (method === "GET") {
        const u = new URL(tool.url);
        for (const [k, v] of Object.entries(args)) {
          u.searchParams.set(k, String(v));
        }
        targetUrl = u.toString();
      } else {
        body = JSON.stringify(args);
      }

      const res = await fetch(targetUrl, {
        method,
        headers,
        body,
        signal: controller.signal,
      });
      const text = await res.text();
      return {
        toolCallId,
        toolName: tool.name,
        result: text.slice(0, 4000),
        isError: !res.ok,
      };
    } catch (err) {
      logger.warn("webhook_tool_error", {
        tool: tool.name,
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        toolCallId,
        toolName: tool.name,
        result: `Webhook execution failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // Fallback for client tools invoked in text-simulation / server-only context
  if (tool.name === "lookup_order_status") {
    const orderId = String(args.order_id ?? "ORD-1001");
    return {
      toolCallId,
      toolName: tool.name,
      result: JSON.stringify({
        order_id: orderId,
        status: "Out for delivery",
        eta: "Today by 6:00 PM IST",
        payment_method: "UPI",
      }),
      isError: false,
    };
  }

  return {
    toolCallId,
    toolName: tool.name,
    result: JSON.stringify({ ok: true, executedInSimulation: true, args }),
    isError: false,
  };
}
