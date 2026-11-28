import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import {
  getSelfHostedServiceAvailability,
  getSelfHostedServicesConfig,
} from "@/lib/env";
import { handleRouteError } from "@/lib/http";
import { ProviderConfigurationError } from "@/lib/providers/errors";
import { signEphemeralToken } from "@/lib/security";

const SttTokenSchema = z
  .object({
    mode: z.enum(["live", "demo", "auto"]).optional(),
  })
  .optional();

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    let mode: "live" | "demo" | "auto" = "auto";
    try {
      const raw = await req.text();
      if (raw.trim()) {
        const parsed = SttTokenSchema.parse(JSON.parse(raw));
        if (parsed?.mode) mode = parsed.mode;
      }
    } catch (e) {
      if (e instanceof z.ZodError) throw e;
    }

    if (mode === "live") {
      const avail = await getSelfHostedServiceAvailability(ctx.residency);
      if (!avail.stt) {
        const cfg = getSelfHostedServicesConfig(ctx.residency);
        throw new ProviderConfigurationError(
          `Live Streaming STT requires self-hosted voxforge-stt service at ${cfg.sttUrl} (start via npm run services:start).`,
          "voxforge-stt",
          ["VOXFORGE_STT_URL"],
        );
      }
    }

    const token = signEphemeralToken({
      sub: ctx.userId,
      workspaceId: ctx.workspaceId,
      scope: "stt_ws",
      mode,
    });
    return NextResponse.json({
      token,
      mode,
      wsPath: `/ws/stt?token=${encodeURIComponent(token)}&mode=${encodeURIComponent(mode)}`,
    });
  } catch (err) {
    return handleRouteError(err, "Failed to mint STT WebSocket token");
  }
}
