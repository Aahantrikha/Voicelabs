import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { generateApiKey } from "@/lib/security";

export async function GET(req: Request) {
  const ctx = await resolveAuthContext(req);
  const keys = await prisma.apiKey.findMany({
    where: { workspaceId: ctx.workspaceId, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      keyPrefix: true,
      scopesJson: true,
      lastUsedAt: true,
      createdAt: true,
    },
  });
  return NextResponse.json({ apiKeys: keys });
}

const CreateKeySchema = z.object({
  name: z.string().min(2).max(80),
  scopes: z.array(z.string()).optional(),
});

export async function POST(req: Request) {
  const ctx = await resolveAuthContext(req);
  try {
    const body = CreateKeySchema.parse(await req.json());
    const { rawKey, keyPrefix, keyHash } = generateApiKey();
    const created = await prisma.apiKey.create({
      data: {
        workspaceId: ctx.workspaceId,
        name: body.name.trim(),
        keyPrefix,
        keyHash,
        scopesJson: JSON.stringify(body.scopes ?? ["all"]),
      },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopesJson: true,
        createdAt: true,
      },
    });
    return NextResponse.json(
      { apiKey: created, rawKey },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid API key payload", issues: err.issues },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Failed to create API key" },
      { status: 500 },
    );
  }
}
