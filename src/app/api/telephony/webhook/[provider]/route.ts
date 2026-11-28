import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { verifyWebhookSignature } from "@/lib/security";

export async function POST(
  req: Request,
  context: { params: Promise<{ provider: string }> },
) {
  const { provider } = await context.params;
  const rawBody = await req.text();
  const sigHeader =
    req.headers.get("x-voxforge-signature") ||
    req.headers.get("x-webhook-signature") ||
    "";
  const secret = process.env.WEBHOOK_SIGNING_SECRET?.trim() || "";

  if (secret) {
    if (!sigHeader) {
      return NextResponse.json(
        { error: "Missing x-voxforge-signature header" },
        { status: 401 },
      );
    }
    const check = verifyWebhookSignature(rawBody, sigHeader, secret);
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 401 });
    }
  }

  logger.info("telephony_webhook_received", {
    provider,
    bytes: rawBody.length,
    signatureVerified: Boolean(sigHeader && secret),
  });

  if (provider === "twilio" || provider === "plivo") {
    const twiml = `<?xml version="1.0" encoding="UTF-8"?><Response><Say>Connected to Voice AI Platform.</Say></Response>`;
    return new NextResponse(twiml, {
      headers: { "Content-Type": "application/xml" },
    });
  }

  return NextResponse.json({
    ok: true,
    provider,
    receivedAt: new Date().toISOString(),
  });
}
