"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Bot,
  Database,
  Mic,
  PhoneCall,
  ShieldCheck,
  Sparkles,
  Volume2,
} from "lucide-react";

interface OverviewData {
  workspace?: {
    name: string;
    residency: string;
    planTier: string;
    zeroRetentionMode: boolean;
    monthlyCharLimit: number;
  };
  counts?: {
    agents: number;
    conversations: number;
    generations: number;
    transcriptions: number;
    calls: number;
  };
  totalsByCategory?: Record<string, { live: number; demo: number }>;
}

interface HealthData {
  ok: boolean;
  services?: {
    stt: boolean;
    tts: boolean;
    llm: boolean;
    voice: boolean;
    allReady: boolean;
    offlineMode: boolean;
    residency: string;
  };
}

export default function DashboardPage() {
  const [usage, setUsage] = useState<OverviewData | null>(null);
  const [health, setHealth] = useState<HealthData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch("/api/analytics/usage").then((r) => r.json()),
      fetch("/api/health").then((r) => r.json()),
    ])
      .then(([u, h]) => {
        setUsage(u);
        setHealth(h);
      })
      .finally(() => setLoading(false));
  }, []);

  const ttsChars =
    (usage?.totalsByCategory?.tts_chars?.live ?? 0) +
    (usage?.totalsByCategory?.tts_chars?.demo ?? 0);

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {usage?.workspace?.name ?? "Voice AI Platform"}
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Full-stack Voice AI workspace for speech synthesis, real-time conversational agents, RAG knowledge, guardrails, and Indian/global telephony.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            {usage?.workspace?.zeroRetentionMode
              ? "Zero Retention ON"
              : "Standard Retention"}
          </span>
          <span className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 font-mono text-xs text-cyan-300">
            {health?.services?.residency ?? "in-residency"}
          </span>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            label: "Voice Agents",
            value: loading ? "..." : String(usage?.counts?.agents ?? 0),
            sub: "Configured orchestrators",
            icon: Bot,
          },
          {
            label: "Speech Generations",
            value: loading ? "..." : String(usage?.counts?.generations ?? 0),
            sub: `${ttsChars.toLocaleString()} TTS chars used`,
            icon: Volume2,
          },
          {
            label: "Conversations",
            value: loading ? "..." : String(usage?.counts?.conversations ?? 0),
            sub: "WebSocket, WebRTC & Telephony",
            icon: Activity,
          },
          {
            label: "Telephony Calls",
            value: loading ? "..." : String(usage?.counts?.calls ?? 0),
            sub: "Exotel, Plivo, Ozonetel, Twilio",
            icon: PhoneCall,
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5"
            >
              <div className="flex items-center justify-between text-zinc-400">
                <span className="text-xs font-medium uppercase tracking-wider">
                  {card.label}
                </span>
                <Icon className="h-4 w-4 text-cyan-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-white">
                {card.value}
              </div>
              <div className="mt-1 text-xs text-zinc-500">{card.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Self-Hosted Service Status Banner */}
      <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Self-Hosted VoxForge Runtime Status
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              All AI inference runs locally via open-weight VoxForge services with zero external AI API calls (
              <code className="rounded bg-zinc-800 px-1 py-0.5">npm run services:start</code>).
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {[
              ["STT (faster-whisper)", health?.services?.stt],
              ["TTS (Kokoro-82M)", health?.services?.tts],
              ["LLM (Qwen3-1.7B)", health?.services?.llm],
              ["Voice Engine", health?.services?.voice],
            ].map(([name, live]) => (
              <span
                key={String(name)}
                className={`rounded-full border px-2.5 py-1 ${
                  live
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-zinc-700 bg-zinc-800/60 text-zinc-400"
                }`}
              >
                {name}: {live ? "ONLINE" : "OFFLINE"}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Module Launchers */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[
          {
            href: "/speech-studio",
            title: "Speech Studio (TTS)",
            desc: "Synthesize speech with model selection, voice parameters, character timestamps, and audio history.",
            icon: Volume2,
          },
          {
            href: "/agents",
            title: "Conversational Voice Agents",
            desc: "Build real-time WebSocket voice agents with barge-in, client/webhook tools, RAG, and guardrails.",
            icon: Bot,
          },
          {
            href: "/voices",
            title: "Voice Library & Cloning",
            desc: "Explore Indian & global voices, design new voices by prompt, or clone with consent safeguards.",
            icon: Mic,
          },
          {
            href: "/knowledge-tools",
            title: "Knowledge Base & Tools",
            desc: "Upload documents for RAG context injection and configure webhook, client, and system tools.",
            icon: Database,
          },
          {
            href: "/telephony",
            title: "India & Global Telephony",
            desc: "Configure Exotel, Ozonetel, Plivo, Twilio & SIP trunks with India residency enforcement.",
            icon: PhoneCall,
          },
          {
            href: "/audio-lab",
            title: "Audio Lab (STT / SFX / Dub)",
            desc: "Transcribe audio with Scribe v2 diarization, generate SFX, transform voices, isolate vocals, and dub.",
            icon: Sparkles,
          },
        ].map((mod) => {
          const Icon = mod.icon;
          return (
            <Link
              key={mod.href}
              href={mod.href}
              className="group rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-5 transition-colors hover:border-cyan-500/40 hover:bg-zinc-900/80"
            >
              <div className="flex items-center justify-between">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-800 text-cyan-400 group-hover:bg-cyan-500/15">
                  <Icon className="h-5 w-5" />
                </div>
                <ArrowRight className="h-4 w-4 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-cyan-400" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-white">
                {mod.title}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                {mod.desc}
              </p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
