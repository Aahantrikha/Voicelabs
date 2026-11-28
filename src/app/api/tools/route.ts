import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveAuthContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(req: Request) {
  const ctx = await resolveAuthContext(req);
  const tools = await prisma.toolDefinition.findMany({
    where: { workspaceId: ctx.workspaceId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      description: true,
      type: true,
      method: true,
      url: true,
      parametersSchemaJson: true,
      systemAction: true,
      timeoutMs: true,
      createdAt: true,
    },
  });
  return NextResponse.json({ tools });
}

const CreateToolSchema = z.object({
  name: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, "Tool name must be alphanumeric/underscore/dash"),
  description: z.string().min(4).max(500),
  type: z.enum(["webhook", "client", "system"]).default("webhook"),
  method: z.enum(["GET", "POST"]).default("POST"),
  url: z.string().url().optional().or(z.literal("")),
  headersJson: z.string().default("{}"),
  parametersSchemaJson: z
    .string()
    .default('{"type":"object","properties":{}}'),
  systemAction: z
    .enum(["end_call", "transfer_to_number", "update_state"])
    .optional(),
  timeoutMs: z.number().int().min(500).max(30_000).default(8000),
});

export async function POST(req: Request) {
  const ctx = await resolveAuthContext(req);
  try {
    const body = CreateToolSchema.parse(await req.json());
    if (body.type === "webhook" && !body.url) {
      return NextResponse.json(
        { error: "Webhook tools require a valid HTTP/HTTPS URL" },
        { status: 400 },
      );
    }
    const tool = await prisma.toolDefinition.create({
      data: {
        workspaceId: ctx.workspaceId,
        name: body.name.trim(),
        description: body.description.trim(),
        type: body.type,
        method: body.method,
        url: body.url || null,
        headersJson: body.headersJson,
        parametersSchemaJson: body.parametersSchemaJson,
        systemAction: body.systemAction ?? null,
        timeoutMs: body.timeoutMs,
      },
    });
    return NextResponse.json({ tool }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid tool definition", issues: err.issues },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Failed to create tool" },
      { status: 500 },
    );
  }
}
