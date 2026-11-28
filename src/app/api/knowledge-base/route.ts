import { NextResponse } from "next/server";
import { resolveAuthContext } from "@/lib/auth";
import { handleRouteError } from "@/lib/http";
import { chunkDocumentText } from "@/lib/orchestrator/knowledge";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, isSafeExternalHttpUrl } from "@/lib/security";

export async function GET(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const documents = await prisma.knowledgeDocument.findMany({
      where: { workspaceId: ctx.workspaceId },
      include: {
        _count: { select: { chunks: true, agentLinks: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ documents });
  } catch (err) {
    return handleRouteError(err, "Failed to list knowledge documents");
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await resolveAuthContext(req);
    const rl = checkRateLimit(`kb:${ctx.workspaceId}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded for knowledge ingestion" },
        { status: 429 },
      );
    }

    const contentType = req.headers.get("content-type") || "";

    let name = "";
    let sourceType: "text" | "file" | "url" = "text";
    let sourceRef: string | null = null;
    let usageMode: "rag" | "full_context" = "rag";
    let contentText = "";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      name = String(form.get("name") ?? "").trim();
      usageMode =
        form.get("usageMode") === "full_context" ? "full_context" : "rag";
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) {
        return NextResponse.json(
          { error: "Non-empty file is required" },
          { status: 400 },
        );
      }
      if (file.size > 5 * 1024 * 1024) {
        return NextResponse.json(
          { error: "File exceeds 5 MB upload limit" },
          { status: 400 },
        );
      }
      sourceType = "file";
      sourceRef = file.name;
      name = name || file.name;
      contentText = await file.text();
    } else {
      const body = (await req.json()) as {
        name?: string;
        sourceType?: "text" | "url";
        url?: string;
        contentText?: string;
        usageMode?: "rag" | "full_context";
      };
      name = String(body.name ?? "").trim();
      usageMode = body.usageMode === "full_context" ? "full_context" : "rag";

      if (body.sourceType === "url" && body.url) {
        sourceType = "url";
        sourceRef = body.url.trim();
        if (!isSafeExternalHttpUrl(sourceRef)) {
          return NextResponse.json(
            { error: "URL blocked by SSRF security policy" },
            { status: 400 },
          );
        }
        const parsed = new URL(sourceRef);
        const fetched = await fetch(sourceRef, {
          redirect: "manual",
          signal: AbortSignal.timeout(8000),
        });
        if (!fetched.ok) {
          return NextResponse.json(
            { error: `Failed to fetch URL (${fetched.status})` },
            { status: 400 },
          );
        }
        const raw = await fetched.text();
        contentText = raw
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 50_000);
        name = name || parsed.hostname;
      } else {
        contentText = String(body.contentText ?? "").trim();
      }
    }

    if (!name || contentText.length < 10) {
      return NextResponse.json(
        { error: "Document name and at least 10 characters of text are required" },
        { status: 400 },
      );
    }

    const chunks = chunkDocumentText(contentText);
    const doc = await prisma.knowledgeDocument.create({
      data: {
        workspaceId: ctx.workspaceId,
        name,
        sourceType,
        sourceRef,
        usageMode,
        contentText,
        charCount: contentText.length,
        chunks: {
          create: chunks.map((c) => ({
            chunkIndex: c.chunkIndex,
            content: c.content,
            keywordsJson: JSON.stringify(c.keywords),
            tokenEstimate: c.tokenEstimate,
          })),
        },
      },
      include: { _count: { select: { chunks: true } } },
    });

    return NextResponse.json({ document: doc }, { status: 201 });
  } catch (err) {
    return handleRouteError(err, "Failed to ingest knowledge document");
  }
}
