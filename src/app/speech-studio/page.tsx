"use client";

import React, { useEffect, useState } from "react";
import { Download, Loader2, Play, Trash2, Volume2 } from "lucide-react";

interface VoiceItem {
  id: string;
  name: string;
  accent?: string | null;
  language: string;
  category: string;
  provider: string;
}

interface ModelItem {
  id: string;
  name: string;
  kind: string;
  description: string;
  latencyLabel: string;
  supportsStyle: boolean;
}

interface GenerationItem {
  id: string;
  inputText: string;
  modelId: string;
  provider: string;
  isDemo: boolean;
  outputFormat: string;
  durationMs: number;
  characterCount: number;
  audioUrl: string;
  createdAt: string;
  voice?: { id: string; name: string; accent?: string | null } | null;
  alignment?: {
    characters: string[];
    characterStartTimesSeconds: number[];
    characterEndTimesSeconds: number[];
  } | null;
}

export default function SpeechStudioPage() {
  const [text, setText] = useState(
    "Namaste! Welcome to VoxForge Studio. Your order ORD-1042 has been dispatched and will arrive by 6 PM today.",
  );
  const [voices, setVoices] = useState<VoiceItem[]>([]);
  const [models, setModels] = useState<ModelItem[]>([]);
  const [history, setHistory] = useState<GenerationItem[]>([]);

  const [voiceId, setVoiceId] = useState("voice_anika_in");
  const [modelId, setModelId] = useState("kokoro-82m-onnx-fp32");
  const [outputFormat, setOutputFormat] = useState("wav");
  const [stability, setStability] = useState(0.5);
  const [similarityBoost, setSimilarityBoost] = useState(0.75);
  const [style, setStyle] = useState(0.1);
  const [speed, setSpeed] = useState(1.0);
  const [speakerBoost, setSpeakerBoost] = useState(true);

  const [generating, setGenerating] = useState(false);
  const [executionMode, setExecutionMode] = useState<"live" | "demo">("live");
  const [error, setError] = useState<string | null>(null);
  const [activeGeneration, setActiveGeneration] = useState<GenerationItem | null>(
    null,
  );
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    try {
      const [vRes, mRes, hRes, meRes] = await Promise.all([
        fetch("/api/voices").then((r) => r.json()),
        fetch("/api/models").then((r) => r.json()),
        fetch("/api/tts/history?kind=tts").then((r) => r.json()),
        fetch("/api/auth/me").then((r) => r.json()),
      ]);
      if (meRes.services && !meRes.services.tts) {
        // Live Mode remains selectable so missing service diagnostics are explicit
      }
      setVoices(vRes.voices ?? []);
      if (vRes.voices?.length && !vRes.voices.some((v: VoiceItem) => v.id === voiceId)) {
        setVoiceId(vRes.voices[0].id);
      }
      const ttsModels = (mRes.models ?? []).filter(
        (m: ModelItem) => m.kind === "tts",
      );
      setModels(ttsModels);
      setHistory(hRes.history ?? []);
      if (hRes.history?.length > 0 && !activeGeneration) {
        setActiveGeneration(hRes.history[0]);
      }
    } catch {
      setError("Failed to load Speech Studio metadata.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setError("Please enter text to synthesize.");
      return;
    }
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          voiceId,
          modelId,
          outputFormat,
          mode: executionMode,
          preferredProvider: executionMode === "demo" ? "demo" : "auto",
          voiceSettings: {
            stability,
            similarity_boost: similarityBoost,
            style,
            speed,
            use_speaker_boost: speakerBoost,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const missing = Array.isArray(data.missingEnvVars) && data.missingEnvVars.length
          ? ` Required config: ${data.missingEnvVars.join(", ")}`
          : "";
        throw new Error(`${data.error || "TTS generation failed"}${missing}`);
      }
      setActiveGeneration(data.generation);
      setHistory((prev) => [data.generation, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Speech generation failed");
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/tts/history?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setHistory((prev) => prev.filter((item) => item.id !== id));
      if (activeGeneration?.id === id) setActiveGeneration(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Speech Studio (Text-to-Speech)
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Synthesize expressive multilingual speech with fine-grained stability, similarity, style, speed, and character-level timestamp alignment.
          </p>
        </div>
        <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setExecutionMode("live");
              setError(null);
            }}
            className={`rounded-md px-3 py-1.5 font-semibold transition ${
              executionMode === "live"
                ? "bg-emerald-500 text-zinc-950"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Live Mode
          </button>
          <button
            type="button"
            onClick={() => {
              setExecutionMode("demo");
              setError(null);
            }}
            className={`rounded-md px-3 py-1.5 font-semibold transition ${
              executionMode === "demo"
                ? "bg-amber-500 text-zinc-950"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            Demo Mode
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left: Composer & Player */}
        <div className="space-y-5 lg:col-span-2">
          <form
            onSubmit={handleGenerate}
            className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Script Input
              </label>
              <span className="text-xs text-zinc-500">
                {text.length} / 5,000 chars
              </span>
            </div>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              maxLength={5000}
              placeholder="Type or paste the script you want to synthesize..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3.5 text-sm text-zinc-100 placeholder-zinc-600 focus:border-cyan-500 focus:outline-none"
            />

            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-zinc-500">
                Supports multilingual &amp; code-switched scripts (English, Hindi, Tamil, etc.)
              </div>
              <button
                type="submit"
                disabled={generating || !text.trim()}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-cyan-400 disabled:opacity-50"
              >
                {generating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
                {generating ? "Generating..." : "Generate Speech"}
              </button>
            </div>
          </form>

          {/* Active Audio Player */}
          {activeGeneration && (
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white">
                    Output Player
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      activeGeneration.isDemo
                        ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                        : "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    }`}
                  >
                    {activeGeneration.isDemo
                      ? "DEMO SYNTHESIZER"
                      : `LIVE (${activeGeneration.provider.toUpperCase()})`}
                  </span>
                  <span className="font-mono text-xs text-zinc-400">
                    {activeGeneration.modelId} · {(activeGeneration.durationMs / 1000).toFixed(2)}s
                  </span>
                </div>
                <a
                  href={activeGeneration.audioUrl}
                  download={`speech-${activeGeneration.id}.${activeGeneration.outputFormat}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .{activeGeneration.outputFormat}
                </a>
              </div>

              <audio
                key={activeGeneration.id}
                controls
                autoPlay
                src={activeGeneration.audioUrl}
                className="w-full"
              />

              {activeGeneration.alignment && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
                  <div className="font-medium text-zinc-300">
                    Character Alignment Telemetry
                  </div>
                  <div className="mt-1">
                    {activeGeneration.alignment.characters.length} character timestamps captured (0.00s →{" "}
                    {activeGeneration.alignment.characterEndTimesSeconds.slice(-1)[0]?.toFixed(2) ?? "0.00"}s)
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Generation History */}
          <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5">
            <h2 className="text-sm font-semibold text-white">
              Generation History
            </h2>
            {loading ? (
              <p className="mt-3 text-xs text-zinc-500">Loading history...</p>
            ) : history.length === 0 ? (
              <p className="mt-3 text-xs text-zinc-500">
                No audio generated yet. Submit a script above to create your first track.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-zinc-800/80">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-zinc-200">
                        {item.inputText}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {item.voice?.name ?? "Default Voice"} · {item.modelId} ·{" "}
                        {item.isDemo ? "Demo" : item.provider} ·{" "}
                        {new Date(item.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveGeneration(item)}
                        className="rounded-lg border border-zinc-700 bg-zinc-800 p-2 text-zinc-200 hover:bg-zinc-700"
                        title="Play"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item.id)}
                        className="rounded-lg border border-zinc-800 bg-zinc-950 p-2 text-zinc-400 hover:text-red-400"
                        title="Delete"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Voice & Model Parameters */}
        <div className="space-y-4 rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-5 h-fit">
          <h2 className="text-sm font-semibold text-white">Synthesis Settings</h2>

          <div>
            <label className="block text-xs font-medium text-zinc-400">
              Voice
            </label>
            <select
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.language})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400">
              Speech Model
            </label>
            <select
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.latencyLabel})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400">
              Output Format
            </label>
            <select
              value={outputFormat}
              onChange={(e) => setOutputFormat(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
            >
              <option value="wav">WAV 16kHz PCM16</option>
              <option value="pcm_16000">PCM 16kHz (WAV Container)</option>
              <option value="pcm_24000">PCM 24kHz HD (WAV Container)</option>
            </select>
          </div>

          <div className="space-y-3 pt-2 border-t border-zinc-800">
            <div>
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Stability</span>
                <span className="font-mono text-zinc-200">{stability.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={stability}
                onChange={(e) => setStability(Number(e.target.value))}
                className="mt-1 w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Similarity Boost</span>
                <span className="font-mono text-zinc-200">{similarityBoost.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={similarityBoost}
                onChange={(e) => setSimilarityBoost(Number(e.target.value))}
                className="mt-1 w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Style Exaggeration</span>
                <span className="font-mono text-zinc-200">{style.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={style}
                onChange={(e) => setStyle(Number(e.target.value))}
                className="mt-1 w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Speed</span>
                <span className="font-mono text-zinc-200">{speed.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.2}
                step={0.05}
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="mt-1 w-full accent-cyan-400"
              />
            </div>

            <label className="flex items-center justify-between pt-1 text-xs text-zinc-300">
              <span>Speaker Boost</span>
              <input
                type="checkbox"
                checked={speakerBoost}
                onChange={(e) => setSpeakerBoost(e.target.checked)}
                className="h-4 w-4 accent-cyan-400"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
