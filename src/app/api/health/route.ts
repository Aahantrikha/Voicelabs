import { NextResponse } from "next/server";
import { getSelfHostedServiceAvailability } from "@/lib/env";
import { prisma } from "@/lib/prisma";

export async function GET() {
  let dbOk = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
  } catch {
    dbOk = false;
  }

  const services = await getSelfHostedServiceAvailability();

  return NextResponse.json({
    ok: dbOk,
    database: dbOk ? "connected" : "error",
    services,
    timestamp: new Date().toISOString(),
  });
}
