import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createUserSession,
  resolveAuthContext,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { getSelfHostedServiceAvailability } from "@/lib/env";
import { handleRouteError } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, hashPassword, verifyPassword } from "@/lib/security";

export async function GET(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const workspace = await prisma.workspace.findUnique({
      where: { id: ctx.workspaceId },
    });
    return NextResponse.json({
      user: { id: ctx.userId, email: ctx.email, name: ctx.name },
      workspace,
      authMethod: ctx.authMethod,
      services: await getSelfHostedServiceAvailability(ctx.residency),
    });
  } catch (err) {
    return handleRouteError(err, "Failed to load session context");
  }
}

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

export async function POST(req: Request) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const rl = checkRateLimit(`auth:login:${ip}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many login attempts" },
        { status: 429 },
      );
    }

    const body = LoginSchema.parse(await req.json());
    const user = await prisma.user.findUnique({
      where: { email: body.email.toLowerCase() },
      include: { memberships: { include: { workspace: true } } },
    });

    if (!user || !verifyPassword(body.password, user.passwordHash)) {
      return NextResponse.json(
        { error: "Invalid email or password" },
        { status: 401 },
      );
    }

    const workspaceId =
      user.memberships[0]?.workspaceId ??
      (
        await prisma.workspace.create({
          data: {
            name: `${user.name}'s Workspace`,
            slug: `ws-${Date.now().toString(36)}`,
            members: { create: { userId: user.id, role: "owner" } },
          },
        })
      ).id;

    const rawToken = await createUserSession(user.id, workspaceId);
    const res = NextResponse.json({
      user: { id: user.id, email: user.email, name: user.name },
      workspaceId,
    });
    res.cookies.set(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 14,
    });
    return res;
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid login payload", issues: err.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: "Login failed" }, { status: 500 });
  }
}

const RegisterSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(80),
  password: z.string().min(8).max(128),
  workspaceName: z.string().min(2).max(80).optional(),
  residency: z
    .enum(["global", "us", "eu-residency", "in-residency", "sg-residency"])
    .optional(),
});

export async function PUT(req: Request) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    const rl = checkRateLimit(`auth:register:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many registration attempts" },
        { status: 429 },
      );
    }

    const body = RegisterSchema.parse(await req.json());
    const email = body.email.toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { error: "Account with this email already exists" },
        { status: 409 },
      );
    }

    const user = await prisma.user.create({
      data: {
        email,
        name: body.name.trim(),
        passwordHash: hashPassword(body.password),
      },
    });

    const workspace = await prisma.workspace.create({
      data: {
        name: body.workspaceName?.trim() || `${body.name}'s Workspace`,
        slug: `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        residency: body.residency || "in-residency",
        members: { create: { userId: user.id, role: "owner" } },
      },
    });

    const rawToken = await createUserSession(user.id, workspace.id);
    const res = NextResponse.json(
      {
        user: { id: user.id, email: user.email, name: user.name },
        workspace,
      },
      { status: 201 },
    );
    res.cookies.set(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 14,
    });
    return res;
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid registration data", issues: err.issues },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: "Registration failed" }, { status: 500 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
