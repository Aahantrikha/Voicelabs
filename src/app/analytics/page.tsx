"use client";

import React, { useEffect, useState } from "react";
import { Activity, MessageSquare } from "lucide-react";

interface UsageSummary {
  totalsByCategory: Record<string, { live: number; demo: number }>;
  counts: Record<string, number>;
}

interface ConversationRow {
  id: string;
  channel: string;
  status: string;
  providerMode: string;
  durationSecs: number;
  interruptionCount: number;
  guardrailTriggered: boolean;
  startedAt: string;
  agent: { name: string };
  _count: { turns: number };
}

interface TurnDetail {
  id: string;
  role: string;
  content: string;
  toolName: string | null;
  latencyMs: number | null;
}

export default function AnalyticsPage() {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [selectedTurns, setSelectedTurns] = useState<TurnDetail[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/analytics/usage").then((r) => r.json()),
      fetch("/api/conversations").then((r) => r.json()),
    ]).then(([u, c]) => {
      setUsage(u);
      setConversations(c.conversations ?? []);
    });
  }, []);

  const inspectConversation = async (id: string) => {
    setSelectedId(id);
    const res = await fetch(`/api/conversations/${id}`);
    const data = await res.json();
    setSelectedTurns(data.conversation?.turns ?? []);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Usage Analytics &amp; Conversation Logs
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Track Live vs. Demo metering across TTS characters, STT seconds, LLM tokens, and inspect persisted agent transcripts.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {Object.entries(usage?.totalsByCategory ?? {}).map(([cat, vals]) => (
          <div
            key={cat}
            className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4"
          >
            <div className="flex items-center justify-between text-[11px] uppercase text-zinc-400">
              <span>{cat.replace(/_/g, " ")}</span>
              <Activity className="h-3.5 w-3.5 text-cyan-400" />
            </div>
            <div className="mt-2 text-xl font-bold text-white">
              {(vals.live + vals.demo).toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-zinc-500">
              Live: {vals.live.toLocaleString()} · Demo: {vals.demo.toLocaleString()}
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <h2 className="text-base font-semibold text-white">
            Conversation History
          </h2>
          {conversations.length === 0 ? (
            <p className="text-xs text-zinc-500">No conversations recorded yet.</p>
          ) : (
            <div className="divide-y divide-zinc-800 text-xs">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void inspectConversation(c.id)}
                  className={`flex w-full items-center justify-between py-3 text-left hover:bg-zinc-900 px-2 rounded ${
                    selectedId === c.id ? "bg-zinc-800/70" : ""
                  }`}
                >
                  <div>
                    <div className="font-medium text-white">
                      {c.agent?.name} · {c.channel}
                    </div>
                    <div className="text-zinc-500">
                      {c._count?.turns ?? 0} turns · {c.durationSecs}s ·{" "}
                      {c.interruptionCount} interruptions
                      {c.guardrailTriggered ? " · Guardrail Triggered" : ""}
                    </div>
                  </div>
                  <span className="rounded bg-zinc-800 px-2 py-0.5 capitalize text-zinc-300">
                    {c.status}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-cyan-400" />
            <h2 className="text-base font-semibold text-white">
              Transcript Inspector
            </h2>
          </div>
          {selectedTurns.length === 0 ? (
            <p className="text-xs text-zinc-500">
              Select a conversation on the left to view full turn-by-turn transcripts and tool calls.
            </p>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
              {selectedTurns.map((t) => (
                <div
                  key={t.id}
                  className="rounded-lg border border-zinc-800 bg-zinc-950 p-3"
                >
                  <div className="flex justify-between text-[10px] uppercase text-zinc-500">
                    <span>
                      {t.role}
                      {t.toolName ? ` (${t.toolName})` : ""}
                    </span>
                    {t.latencyMs ? <span>{t.latencyMs}ms</span> : null}
                  </div>
                  <p className="mt-1 text-zinc-200">{t.content}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
