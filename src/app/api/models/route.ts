import { NextResponse } from "next/server";
import { getSelfHostedServiceAvailability } from "@/lib/env";
import { PLATFORM_MODELS } from "@/lib/providers/types";

export async function GET() {
  const services = await getSelfHostedServiceAvailability();
  return NextResponse.json({
    models: PLATFORM_MODELS,
    services,
  });
}
