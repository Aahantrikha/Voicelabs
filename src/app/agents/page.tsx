"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bot, Loader2, Plus, Trash2 } from "lucide-react";

interface AgentItem {
  id: string;
  name: string;
  description: string | null;
  language: string;
  llmModel: string;
  ttsModelId: string;
  version: number;
  voice?: { name: string; accent: string | null } | null;
  _count?: { conversations: number; evalRuns: number };
}

interface VoiceOption {
  id: string;
  name: string;
  language: string;
  provider: string;
  externalVoiceId?: string | null;
}

export default function AgentsPage() {
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [name, setName] = useState("");
  const [firstMessage, setFirstMessage] = useState(
    "Hello! Thanks for calling. How can I help you today?",
  );
  const [systemPrompt, setSystemPrompt] = useState(
    "You are a concise, helpful voice assistant. Answer accurately and politely in 1-3 short sentences.",
  );
  const [llmProvider, setLlmProvider] = useState("voxforge-llm");
  const [llmModel, setLlmModel] = useState("qwen3-1.7b-q4_k_m");
  const [voiceId, setVoiceId] = useState("");
  const [asrProvider, setAsrProvider] = useState("voxforge-stt");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const [aData, vData] = await Promise.all([
      fetch("/api/agents").then((r) => r.json()),
      fetch("/api/voices").then((r) => r.json()),
    ]);
    setAgents(aData.agents ?? []);
    const loadedVoices = (vData.voices ?? []) as VoiceOption[];
    setVoices(loadedVoices);
    if (loadedVoices.length > 0 && !voiceId) {
      setVoiceId(loadedVoices[0].id);
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          firstMessage,
          systemPrompt,
          llmProvider,
          llmModel,
          ttsProvider: "auto",
          voiceId: voiceId || undefined,
          asrProvider,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create agent");
      setShowCreate(false);
      setName("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create agent");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/agents/${id}`, { method: "DELETE" });
    if (res.ok) setAgents((prev) => prev.filter((a) => a.id !== id));
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Conversational Voice Agents
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Configure full-duplex voice agents with Knowledge Base RAG, Client/Webhook/System tools, Guardrails, and live WebSocket testing.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((s) => !s)}
          className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-cyan-400"
        >
          <Plus className="h-4 w-4" />
          New Agent
        </button>
      </div>

      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4"
        >
          <h2 className="text-base font-semibold text-white">Create Voice Agent</h2>
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Agent Name (e.g. Support Agent)"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
            <select
              value={llmProvider}
              onChange={(e) => {
                const p = e.target.value;
                setLlmProvider(p);
                if (p === "voxforge-llm" || p === "auto") {
                  setLlmModel("qwen3-1.7b-q4_k_m");
                }
              }}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            >
              <option value="auto">LLM: Auto (Self-Hosted VoxForge)</option>
              <option value="voxforge-llm">LLM: VoxForge Qwen3 Local</option>
              <option value="demo">LLM: Demo Simulator</option>
            </select>
            <select
              value={llmModel}
              onChange={(e) => setLlmModel(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            >
              <option value="qwen3-1.7b-q4_k_m">qwen3-1.7b-q4_k_m (Local Vulkan/CPU)</option>
              <option value="qwen3-0.6b-q4_k_m">qwen3-0.6b-q4_k_m (Lightweight)</option>
            </select>
            <select
              value={asrProvider}
              onChange={(e) => setAsrProvider(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            >
              <option value="voxforge-stt">STT: VoxForge faster-whisper</option>
              <option value="whisper">STT: Whisper Compatible</option>
              <option value="browser_demo">STT: Browser Demo Dictation</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Voice</label>
            <select
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.language} · {v.provider}{v.externalVoiceId ? " · Self-Hosted Profile" : ""})
                </option>
              ))}
            </select>
          </div>
          <input
            required
            value={firstMessage}
            onChange={(e) => setFirstMessage(e.target.value)}
            placeholder="First greeting message"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
          />
          <textarea
            required
            rows={4}
            value={systemPrompt}
            onChange={(e) => setSystemPrompt(e.target.value)}
            placeholder="System instructions..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-sm text-white"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950"
            >
              {creating && <Loader2 className="h-4 w-4 animate-spin" />}
              Create Agent
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-300"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-sm text-zinc-500">Loading agents...</p>
      ) : agents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 p-10 text-center text-sm text-zinc-400">
          No agents configured yet. Click &ldquo;New Agent&rdquo; above to create one.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {agents.map((a) => (
            <div
              key={a.id}
              className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-500/10 text-cyan-400">
                      <Bot className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-semibold text-white">
                        {a.name}
                      </h3>
                      <p className="text-xs text-zinc-500">
                        v{a.version} · {a.llmModel} · {a.voice?.name ?? "Default Voice"}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(a.id)}
                    className="text-zinc-500 hover:text-red-400"
                    title="Delete Agent"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {a.description && (
                  <p className="mt-3 text-xs text-zinc-400">{a.description}</p>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-zinc-800 pt-3 text-xs text-zinc-400">
                <span>
                  {a._count?.conversations ?? 0} conversations ·{" "}
                  {a._count?.evalRuns ?? 0} evals
                </span>
                <Link
                  href={`/agents/${a.id}`}
                  className="inline-flex items-center gap-1 font-semibold text-cyan-400 hover:text-cyan-300"
                >
                  Open Studio &amp; Test
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
