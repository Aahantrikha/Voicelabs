import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const DEFAULT_DEV_SECRET =
  "local-dev-session-secret-change-in-production-32chars";

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || DEFAULT_DEV_SECRET;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(":");
  if (!salt || !key) return false;
  const derived = scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, "hex");
  if (derived.length !== keyBuf.length) return false;
  return timingSafeEqual(derived, keyBuf);
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function generateApiKey(): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const rawSecret = randomBytes(24).toString("base64url");
  const rawKey = `sk_el_${rawSecret}`;
  const keyPrefix = rawKey.slice(0, 12);
  const keyHash = sha256Hex(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

export interface EphemeralTokenPayload {
  sub: string;
  workspaceId: string;
  scope: "agent_ws" | "agent_webrtc" | "stt_ws";
  agentId?: string;
  mode?: "live" | "demo" | "auto";
  exp: number;
}

export function signEphemeralToken(
  payload: Omit<EphemeralTokenPayload, "exp">,
  ttlSeconds = 600,
): string {
  const fullPayload: EphemeralTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString(
    "base64url",
  );
  const sig = createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyEphemeralToken(
  token: string,
): EphemeralTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as EphemeralTokenPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Verifies or generates VoxForge HMAC-SHA256 webhook signature headers:
 * `t=<unix_seconds>,v0=<hmac_sha256_hex>` over `${timestamp}.${rawBody}`.
 */
export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest("hex");
  return `t=${timestampSec},v0=${digest}`;
}

export function verifyWebhookSignature(
  rawBody: string,
  sigHeader: string,
  secret: string,
  toleranceSeconds = 1800,
): { ok: true; timestamp: number } | { ok: false; error: string } {
  if (!sigHeader) return { ok: false, error: "Missing signature header" };
  if (!secret) return { ok: false, error: "Webhook secret not configured" };

  const parts = sigHeader.split(",").map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith("t="))?.slice(2);
  const v0Part = parts.find((p) => p.startsWith("v0="))?.slice(3);

  if (!tPart || !v0Part) {
    return { ok: false, error: "No signature hash found with expected scheme v0" };
  }
  const timestamp = Number(tPart);
  if (!Number.isFinite(timestamp)) {
    return { ok: false, error: "Invalid signature timestamp" };
  }
  const ageSeconds = Math.floor(Date.now() / 1000) - timestamp;
  if (ageSeconds > toleranceSeconds || ageSeconds < -300) {
    return { ok: false, error: "Timestamp outside the tolerance zone" };
  }

  const expected = createHmac("sha256", secret)
    .update(`${tPart}.${rawBody}`)
    .digest("hex");

  const sigBuf = Buffer.from(v0Part, "hex");
  const expBuf = Buffer.from(expected, "hex");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, error: "Signature hash mismatch" };
  }
  return { ok: true, timestamp };
}

interface RateEntry {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateEntry>();

export function checkRateLimit(
  key: string,
  maxRequests = 60,
  windowMs = 60_000,
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    const resetAt = now + windowMs;
    rateBuckets.set(key, { count: 1, resetAt });
    return { allowed: true, remaining: maxRequests - 1, resetAt };
  }
  if (current.count >= maxRequests) {
    return { allowed: false, remaining: 0, resetAt: current.resetAt };
  }
  current.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - current.count),
    resetAt: current.resetAt,
  };
}

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "metadata.google.internal" ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return false;
    }
    if (host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
      return false;
    }
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}
