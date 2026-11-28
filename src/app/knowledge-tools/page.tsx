"use client";

import React, { useEffect, useState } from "react";
import { BookOpen, Loader2, Trash2, Wrench } from "lucide-react";

interface KbDoc {
  id: string;
  name: string;
  sourceType: string;
  usageMode: string;
  charCount: number;
  _count?: { chunks: number; agentLinks: number };
}

interface ToolItem {
  id: string;
  name: string;
  description: string;
  type: string;
  method: string;
  url: string | null;
  systemAction: string | null;
}

export default function KnowledgeToolsPage() {
  const [docs, setDocs] = useState<KbDoc[]>([]);
  const [tools, setTools] = useState<ToolItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  // KB form
  const [docName, setDocName] = useState("");
  const [docText, setDocText] = useState("");
  const [usageMode, setUsageMode] = useState<"rag" | "full_context">("rag");
  const [ingesting, setIngesting] = useState(false);

  // Tool form
  const [toolName, setToolName] = useState("");
  const [toolDesc, setToolDesc] = useState("");
  const [toolType, setToolType] = useState<"webhook" | "client" | "system">("webhook");
  const [toolUrl, setToolUrl] = useState("https://httpbin.org/post");
  const [savingTool, setSavingTool] = useState(false);

  const load = async () => {
    const [kRes, tRes] = await Promise.all([
      fetch("/api/knowledge-base").then((r) => r.json()),
      fetch("/api/tools").then((r) => r.json()),
    ]);
    setDocs(kRes.documents ?? []);
    setTools(tRes.tools ?? []);
  };

  useEffect(() => {
    void load();
  }, []);

  const addDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    setIngesting(true);
    setError(null);
    const res = await fetch("/api/knowledge-base", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: docName,
        contentText: docText,
        usageMode,
      }),
    });
    const data = await res.json();
    setIngesting(false);
    if (!res.ok) return setError(data.error || "Failed to ingest document");
    setDocName("");
    setDocText("");
    await load();
  };

  const addTool = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTool(true);
    setError(null);
    const res = await fetch("/api/tools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: toolName,
        description: toolDesc,
        type: toolType,
        url: toolType === "webhook" ? toolUrl : undefined,
      }),
    });
    const data = await res.json();
    setSavingTool(false);
    if (!res.ok) return setError(data.error || "Failed to create tool");
    setToolName("");
    setToolDesc("");
    await load();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Knowledge Base &amp; Agent Tools
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Ingest domain documents for RAG context injection and define server webhooks, client tools, and system actions.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Knowledge Base */}
        <div className="space-y-4">
          <form
            onSubmit={addDoc}
            className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3"
          >
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-cyan-400" />
              <h2 className="text-base font-semibold text-white">
                Add Knowledge Document
              </h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                required
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder="Document title (e.g. Warranty FAQ)"
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
              <select
                value={usageMode}
                onChange={(e) => setUsageMode(e.target.value as "rag" | "full_context")}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              >
                <option value="rag">RAG Chunk Retrieval</option>
                <option value="full_context">Full Context Prompt</option>
              </select>
            </div>
            <textarea
              required
              rows={4}
              value={docText}
              onChange={(e) => setDocText(e.target.value)}
              placeholder="Paste policy, FAQ, or product catalog text..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-white"
            />
            <button
              type="submit"
              disabled={ingesting}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-zinc-950"
            >
              {ingesting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Ingest &amp; Index Chunks
            </button>
          </form>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-2">
            <h3 className="text-sm font-semibold text-white">Indexed Documents</h3>
            {docs.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium text-zinc-200">{d.name}</div>
                  <div className="text-zinc-500">
                    {d.usageMode} · {d._count?.chunks ?? 0} chunks · {d.charCount} chars
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/knowledge-base/${d.id}`, { method: "DELETE" });
                    await load();
                  }}
                  className="text-zinc-500 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Tools */}
        <div className="space-y-4">
          <form
            onSubmit={addTool}
            className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3"
          >
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-indigo-400" />
              <h2 className="text-base font-semibold text-white">
                Register Agent Tool
              </h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                required
                value={toolName}
                onChange={(e) => setToolName(e.target.value)}
                placeholder="snake_case_name"
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
              <select
                value={toolType}
                onChange={(e) => setToolType(e.target.value as "webhook" | "client" | "system")}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              >
                <option value="webhook">Server Webhook Tool</option>
                <option value="client">Client-Side Tool</option>
                <option value="system">System Tool</option>
              </select>
            </div>
            <input
              required
              value={toolDesc}
              onChange={(e) => setToolDesc(e.target.value)}
              placeholder="When should the agent call this tool?"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            {toolType === "webhook" && (
              <input
                required
                value={toolUrl}
                onChange={(e) => setToolUrl(e.target.value)}
                placeholder="https://api.example.com/crm-lookup"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
            )}
            <button
              type="submit"
              disabled={savingTool}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white"
            >
              {savingTool && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create Tool
            </button>
          </form>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-2">
            <h3 className="text-sm font-semibold text-white">Registered Tools</h3>
            {tools.map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-xs"
              >
                <div>
                  <div className="font-mono font-medium text-zinc-200">
                    {t.name}{" "}
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase text-cyan-300">
                      {t.type}
                    </span>
                  </div>
                  <div className="text-zinc-500">{t.description}</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/tools/${t.id}`, { method: "DELETE" });
                    await load();
                  }}
                  className="text-zinc-500 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
