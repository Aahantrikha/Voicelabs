type LogLevel = "debug" | "info" | "warn" | "error";

const REDACT_KEYS = new Set([
  "apiKey",
  "api_key",
  "x-voxforge-service-token",
  "authorization",
  "password",
  "passwordHash",
  "token",
  "secret",
  "keyHash",
]);

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[max-depth]";
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => sanitize(v, depth + 1));

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = REDACT_KEYS.has(k) ? "[REDACTED]" : sanitize(v, depth + 1);
  }
  return out;
}

export function log(
  level: LogLevel,
  event: string,
  meta?: Record<string, unknown>,
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(meta ? { meta: sanitize(meta) } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (event: string, meta?: Record<string, unknown>) =>
    log("debug", event, meta),
  info: (event: string, meta?: Record<string, unknown>) =>
    log("info", event, meta),
  warn: (event: string, meta?: Record<string, unknown>) =>
    log("warn", event, meta),
  error: (event: string, meta?: Record<string, unknown>) =>
    log("error", event, meta),
};
