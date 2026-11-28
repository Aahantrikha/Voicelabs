import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  const ctx = await resolveAuthContext(req);
  const workspace = await prisma.workspace.findUnique({
    where: { id: ctx.workspaceId },
  });
  return NextResponse.json({ workspace });
}

const UpdateWorkspaceSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  residency: z
    .enum(["global", "us", "eu-residency", "in-residency", "sg-residency"])
    .optional(),
  zeroRetentionMode: z.boolean().optional(),
  monthlyCharLimit: z.number().int().min(1000).max(50_000_000).optional(),
  monthlyMinuteLimit: z.number().int().min(10).max(1_000_000).optional(),
});

export async function PATCH(req: Request) {
  const ctx = await resolveAuthContext(req);
  try {
    const body = UpdateWorkspaceSchema.parse(await req.json());
    const workspace = await prisma.workspace.update({
      where: { id: ctx.workspaceId },
      data: body,
    });
    return NextResponse.json({ workspace });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid workspace update", issues: err.issues },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Failed to update workspace" },
      { status: 500 },
    );
  }
}
