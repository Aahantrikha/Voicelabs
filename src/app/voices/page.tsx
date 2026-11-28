"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Mic, Search, ShieldAlert, Sparkles, Trash2 } from "lucide-react";

interface Voice {
  id: string;
  workspaceId: string | null;
  name: string;
  description: string | null;
  category: string;
  provider: string;
  accent: string | null;
  language: string;
  useCase: string | null;
  consentVerified: boolean;
}

export default function VoicesPage() {
  const [voices, setVoices] = useState<Voice[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [loading, setLoading] = useState(true);

  // Instant Voice Cloning state
  const [cloneName, setCloneName] = useState("");
  const [cloneDesc, setCloneDesc] = useState("");
  const [cloneLang, setCloneLang] = useState("en-IN");
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentStatement, setConsentStatement] = useState(
    "I confirm I own or hold explicit written authorization from the speaker to clone this voice.",
  );
  const [cloning, setCloning] = useState(false);

  // Voice Design state
  const [designName, setDesignName] = useState("");
  const [designDesc, setDesignDesc] = useState("");
  const [designing, setDesigning] = useState(false);
  const [designPreviewUrl, setDesignPreviewUrl] = useState<string | null>(null);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchVoices = async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (categoryFilter) params.set("category", categoryFilter);
    const res = await fetch(`/api/voices?${params.toString()}`);
    const data = await res.json();
    setVoices(data.voices ?? []);
    setLoading(false);
  };

  useEffect(() => {
    void fetchVoices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryFilter]);

  const handleClone = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);

    if (!consentChecked) {
      setErrorMsg("You must explicitly confirm speaker consent before cloning.");
      return;
    }
    if (!cloneFile) {
      setErrorMsg("Upload an audio sample (WAV/MP3/WebM) to clone.");
      return;
    }

    setCloning(true);
    try {
      const form = new FormData();
      form.append("name", cloneName);
      form.append("description", cloneDesc);
      form.append("language", cloneLang);
      form.append("consentConfirmed", String(consentChecked));
      form.append("consentStatement", consentStatement);
      form.append("sample", cloneFile);

      const res = await fetch("/api/voices/clone", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Voice clone failed");

      setStatusMsg(
        `Created cloned voice "${data.voice.name}" (${data.isDemo ? "Demo Mode profile" : "VoxForge Self-Hosted Voice Engine"}).`,
      );
      setCloneName("");
      setCloneDesc("");
      setCloneFile(null);
      setConsentChecked(false);
      await fetchVoices();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Voice clone failed");
    } finally {
      setCloning(false);
    }
  };

  const handleDesign = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    setDesigning(true);
    try {
      const res = await fetch("/api/voices/design", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          voiceName: designName,
          voiceDescription: designDesc,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Voice design failed");

      setDesignPreviewUrl(
        `data:${data.contentType};base64,${data.previewBase64}`,
      );
      setStatusMsg(
        `Designed voice "${data.voice.name}" (${data.isDemo ? "Demo preview" : "Live"}).`,
      );
      setDesignName("");
      setDesignDesc("");
      await fetchVoices();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Voice design failed");
    } finally {
      setDesigning(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/voices/${id}`, { method: "DELETE" });
    if (res.ok) {
      setVoices((prev) => prev.filter((v) => v.id !== id));
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Voice Library, Design &amp; Cloning
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Browse premade &amp; Indian multilingual voices, design synthetic voices from text prompts, or clone authorized voices with verified consent logs.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {statusMsg}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Instant Voice Cloning with Consent Gate */}
        <form
          onSubmit={handleClone}
          className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Mic className="h-4 w-4 text-cyan-400" />
            <h2 className="text-base font-semibold text-white">
              Consented Reference Profiling (Acoustic QA + Proxy)
            </h2>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Records speaker consent &amp; validates acoustic SNR/duration. Locally creates a Kokoro style-vector proxy; genuine zero-shot cloning / voice adaptation runs on dedicated GPU tier (<code className="text-zinc-300">IndicF5</code> / <code className="text-zinc-300">Chatterbox</code>).
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            <input
              required
              value={cloneName}
              onChange={(e) => setCloneName(e.target.value)}
              placeholder="Voice name (e.g. Support Rep)"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
            <input
              value={cloneLang}
              onChange={(e) => setCloneLang(e.target.value)}
              placeholder="Language (e.g. en-IN, hi-IN)"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
          </div>

          <input
            value={cloneDesc}
            onChange={(e) => setCloneDesc(e.target.value)}
            placeholder="Voice description & tone..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
          />

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              Clean Speech Sample (WAV / MP3 / WebM, max 20 MB)
            </label>
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => setCloneFile(e.target.files?.[0] ?? null)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-300"
            />
          </div>

          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <ShieldAlert className="h-4 w-4" />
              Mandatory Consent &amp; Authorization Attestation
            </div>
            <textarea
              rows={2}
              value={consentStatement}
              onChange={(e) => setConsentStatement(e.target.value)}
              className="w-full rounded border border-zinc-800 bg-zinc-950 p-2 text-xs text-zinc-300"
            />
            <label className="flex items-start gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 accent-cyan-400"
              />
              <span>
                I verify that I have explicit legal authorization and consent from the speaker to clone this voice.
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={cloning}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-cyan-400 disabled:opacity-50"
          >
            {cloning && <Loader2 className="h-4 w-4 animate-spin" />}
            Register Speaker Profile
          </button>
        </form>

        {/* Style-Vector Blending */}
        <form
          onSubmit={handleDesign}
          className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-400" />
            <h2 className="text-base font-semibold text-white">
              Style-Vector Blending (Voice Design)
            </h2>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Blends licensed Kokoro speaker style tensors (<code className="text-zinc-300">.npy</code>) deterministically from your descriptor. Not genuine voice cloning.
          </p>

          <input
            required
            value={designName}
            onChange={(e) => setDesignName(e.target.value)}
            placeholder="Designed voice name (e.g. Warm Documentary Host)"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
          />

          <textarea
            required
            rows={4}
            value={designDesc}
            onChange={(e) => setDesignDesc(e.target.value)}
            placeholder="Describe age, gender, accent, pacing, and emotional timbre (e.g. Calm 35-year-old Indian female narrator with crisp diction)..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-sm text-white"
          />

          <button
            type="submit"
            disabled={designing}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
          >
            {designing && <Loader2 className="h-4 w-4 animate-spin" />}
            Generate Designed Voice
          </button>

          {designPreviewUrl && (
            <div className="pt-2">
              <div className="mb-1 text-xs text-zinc-400">Latest Design Preview</div>
              <audio controls src={designPreviewUrl} className="w-full" />
            </div>
          )}
        </form>
      </div>

      {/* Voice Catalog */}
      <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-white">Voice Catalog</h2>
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-500" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void fetchVoices()}
                placeholder="Search accent, name..."
                className="rounded-lg border border-zinc-800 bg-zinc-950 pl-8 pr-3 py-1.5 text-xs text-white"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200"
            >
              <option value="">All Categories</option>
              <option value="premade">Premade</option>
              <option value="library">Library</option>
              <option value="cloned">Cloned</option>
              <option value="designed">Designed</option>
            </select>
            <button
              type="button"
              onClick={() => void fetchVoices()}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-700"
            >
              Search
            </button>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-zinc-500">Loading voices...</p>
        ) : voices.length === 0 ? (
          <p className="text-xs text-zinc-500">No voices matched your filter.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {voices.map((v) => (
              <div
                key={v.id}
                className="rounded-lg border border-zinc-800 bg-zinc-950 p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">{v.name}</h3>
                    <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] uppercase text-zinc-300">
                      {v.category}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-400 line-clamp-2">
                    {v.description || "Custom voice profile"}
                  </p>
                </div>

                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>
                    {v.accent ?? "Neutral"} · {v.language}
                    {v.consentVerified ? " · Consent Verified" : ""}
                  </span>
                  {v.workspaceId && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(v.id)}
                      className="text-zinc-500 hover:text-red-400"
                      title="Delete custom voice"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
