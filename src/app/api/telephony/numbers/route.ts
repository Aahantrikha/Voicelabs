import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  const ctx = await resolveAuthContext(req);
  const [numbers, calls] = await Promise.all([
    prisma.phoneNumber.findMany({
      where: { workspaceId: ctx.workspaceId },
      include: { assignedAgent: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.callLog.findMany({
      where: { workspaceId: ctx.workspaceId },
      include: {
        agent: { select: { id: true, name: true } },
        phoneNumber: { select: { id: true, phoneNumber: true, provider: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
  ]);
  return NextResponse.json({ numbers, calls });
}

const CreateNumberSchema = z.object({
  phoneNumber: z
    .string()
    .regex(/^\+[1-9]\d{6,14}$/, "Use E.164 format e.g. +918045681234"),
  label: z.string().min(2).max(80),
  provider: z.enum(["twilio", "sip_trunk", "exotel", "ozonetel", "plivo"]),
  residency: z
    .enum(["in-residency", "global", "us", "eu-residency", "sg-residency"])
    .default("in-residency"),
  assignedAgentId: z.string().nullable().optional(),
  sipConfigJson: z.string().default("{}"),
});

export async function POST(req: Request) {
  const ctx = await resolveAuthContext(req);
  try {
    const body = CreateNumberSchema.parse(await req.json());

    // Enforce India TRAI / Domestic Anchored Terms routing policy
    if (
      body.phoneNumber.startsWith("+91") &&
      body.residency !== "in-residency"
    ) {
      return NextResponse.json(
        {
          error:
            "Domestic Anchored Terms not met: Indian (+91) numbers require in-residency routing.",
        },
        { status: 400 },
      );
    }

    const created = await prisma.phoneNumber.create({
      data: {
        workspaceId: ctx.workspaceId,
        phoneNumber: body.phoneNumber,
        label: body.label.trim(),
        provider: body.provider,
        residency: body.residency,
        assignedAgentId: body.assignedAgentId ?? null,
        sipConfigJson: body.sipConfigJson,
      },
      include: { assignedAgent: { select: { id: true, name: true } } },
    });
    return NextResponse.json({ number: created }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid phone number payload", issues: err.issues },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Failed to add phone number" },
      { status: 500 },
    );
  }
}
