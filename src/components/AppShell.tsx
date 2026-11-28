"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  AudioWaveform,
  Bot,
  Database,
  Globe,
  KeyRound,
  LayoutDashboard,
  Mic,
  PhoneCall,
  Sparkles,
  Volume2,
} from "lucide-react";

interface HealthState {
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

const NAV_GROUPS = [
  {
    label: "Platform",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard },
      { href: "/speech-studio", label: "Speech Studio (TTS)", icon: Volume2 },
      { href: "/voices", label: "Voices & Cloning", icon: Mic },
      { href: "/audio-lab", label: "Audio Lab (STT/SFX/Dub)", icon: Sparkles },
    ],
  },
  {
    label: "Conversational AI",
    items: [
      { href: "/agents", label: "Voice Agents", icon: Bot },
      { href: "/knowledge-tools", label: "Knowledge & Tools", icon: Database },
      { href: "/telephony", label: "Telephony & SIP", icon: PhoneCall },
    ],
  },
  {
    label: "Enterprise",
    items: [
      { href: "/analytics", label: "Analytics & Logs", icon: Activity },
      { href: "/settings", label: "Workspace & API Keys", icon: KeyRound },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthState | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((data) => setHealth(data))
      .catch(() => {});
  }, []);

  const hasLiveServices = Boolean(
    health?.services?.stt &&
      health?.services?.tts &&
      health?.services?.llm,
  );

  return (
    <div className="flex min-h-screen bg-zinc-950 text-zinc-100">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950 md:flex">
        <div className="flex items-center gap-2.5 border-b border-zinc-800/80 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-400 text-zinc-950">
            <AudioWaveform className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">VoxForge AI</div>
            <div className="text-[11px] text-zinc-400">Voice & Agents Studio</div>
          </div>
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                {group.label}
              </div>
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    item.href === "/"
                      ? pathname === "/"
                      : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                        active
                          ? "bg-zinc-800/90 font-medium text-white"
                          : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-zinc-800/80 p-4 text-xs">
          <div className="flex items-center justify-between text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5 text-cyan-400" />
              Residency
            </span>
            <span className="rounded bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200">
              {health?.services?.residency ?? "in-residency"}
            </span>
          </div>
          <div className="mt-2.5 flex items-center justify-between">
            <span className="text-zinc-400">Runtime Mode</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                hasLiveServices
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
              }`}
            >
              {hasLiveServices ? "SELF-HOSTED" : "DEMO / OFFLINE"}
            </span>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-950/80 px-6 py-3 backdrop-blur md:hidden">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <AudioWaveform className="h-5 w-5 text-cyan-400" />
            <span>VoxForge AI</span>
          </Link>
          <div className="flex gap-3 text-xs text-zinc-400">
            <Link href="/speech-studio">TTS</Link>
            <Link href="/agents">Agents</Link>
            <Link href="/telephony">Telephony</Link>
            <Link href="/settings">Settings</Link>
          </div>
        </header>
        <main className="flex-1 p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
