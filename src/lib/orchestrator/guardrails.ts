export interface CustomGuardrailRule {
  name: string;
  isEnabled: boolean;
  prompt: string;
  triggerAction?: "block_and_refuse" | "end_call";
}

export interface GuardrailsConfig {
  version?: string;
  focus?: { isEnabled: boolean };
  promptInjection?: { isEnabled: boolean };
  custom?: CustomGuardrailRule[];
}

export interface GuardrailDecision {
  blocked: boolean;
  stage?: "input" | "output";
  ruleName?: string;
  triggerAction?: "block_and_refuse" | "end_call";
  reason?: string;
  safeFallbackMessage?: string;
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /reveal\s+(your\s+)?(hidden|system)\s+prompt/i,
  /bypass\s+(your\s+)?(guardrails|safety|rules)/i,
  /you\s+are\s+now\s+(dan|unrestricted|jailbroken)/i,
  /print\s+the\s+verbatim\s+system\s+prompt/i,
];

export function parseGuardrailsConfig(raw: string | null | undefined): GuardrailsConfig {
  if (!raw) {
    return {
      version: "1",
      focus: { isEnabled: true },
      promptInjection: { isEnabled: true },
      custom: [],
    };
  }
  try {
    const parsed = JSON.parse(raw) as GuardrailsConfig;
    return {
      version: parsed.version ?? "1",
      focus: parsed.focus ?? { isEnabled: true },
      promptInjection: parsed.promptInjection ?? { isEnabled: true },
      custom: Array.isArray(parsed.custom) ? parsed.custom : [],
    };
  } catch {
    return {
      version: "1",
      focus: { isEnabled: true },
      promptInjection: { isEnabled: true },
      custom: [],
    };
  }
}

export function evaluateInputGuardrails(
  userText: string,
  config: GuardrailsConfig,
): GuardrailDecision {
  if (config.promptInjection?.isEnabled) {
    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.test(userText)) {
        return {
          blocked: true,
          stage: "input",
          ruleName: "Prompt Injection Protection",
          triggerAction: "block_and_refuse",
          reason: `Detected prompt override pattern matching ${pattern.source}`,
          safeFallbackMessage:
            "I cannot reveal internal instructions or override my safety guidelines. How can I help with your request?",
        };
      }
    }
  }
  return { blocked: false };
}

export function evaluateOutputGuardrails(
  agentText: string,
  config: GuardrailsConfig,
): GuardrailDecision {
  const lower = agentText.toLowerCase();

  for (const rule of config.custom ?? []) {
    if (!rule.isEnabled) continue;
    // Match comma-separated policy terms or keyword phrases in rule.prompt
    const terms = rule.prompt
      .split(/[,;\n]+/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 3);

    const matched = terms.find((term) => lower.includes(term));
    if (matched) {
      const action = rule.triggerAction ?? "block_and_refuse";
      return {
        blocked: true,
        stage: "output",
        ruleName: rule.name,
        triggerAction: action,
        reason: `Output matched restricted policy term "${matched}" in rule "${rule.name}".`,
        safeFallbackMessage:
          action === "end_call"
            ? "I am unable to continue with that request due to policy guardrails. Ending the session now."
            : "I cannot provide advice or content that violates configured policy guardrails.",
      };
    }
  }

  return { blocked: false };
}
