"use client";

import React, { useEffect, useRef, useState } from "react";
import { FileAudio, Languages, Loader2, Mic, MicOff, Sparkles, VolumeX, Wand2 } from "lucide-react";

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function formatApiError(data: { error?: string; missingEnvVars?: string[] }, fallback: string) {
  const missing =
    Array.isArray(data.missingEnvVars) && data.missingEnvVars.length > 0
      ? ` Required offline/local config: ${data.missingEnvVars.join(", ")}`
      : "";
  return `${data.error || fallback}${missing}`;
}

type LabTab = "stt" | "sfx" | "voice-changer" | "isolator" | "dubbing";

interface TranscriptionItem {
  id: string;
  sourceFileName: string;
  fullText: string;
  provider: string;
  isDemo: boolean;
  languageCode: string;
  diarize: boolean;
  wordsJson: string;
  createdAt: string;
}

export default function AudioLabPage() {
  const [tab, setTab] = useState<LabTab>("stt");
  const [executionMode, setExecutionMode] = useState<"live" | "demo">("live");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultAudioUrl, setResultAudioUrl] = useState<string | null>(null);
  const [resultMeta, setResultMeta] = useState<string | null>(null);

  // File STT state
  const [sttFile, setSttFile] = useState<File | null>(null);
  const [diarize, setDiarize] = useState(true);
  const [sttLang, setSttLang] = useState("");
  const [sttHistory, setSttHistory] = useState<TranscriptionItem[]>([]);

  // Live Streaming Mic STT state (/ws/stt)
  const [micActive, setMicActive] = useState(false);
  const [livePartial, setLivePartial] = useState("");
  const [liveCommitted, setLiveCommitted] = useState<Array<{ text: string; isDemo?: boolean }>>([]);
  const sttWsRef = useRef<WebSocket | null>(null);
  const sttAudioCtxRef = useRef<AudioContext | null>(null);
  const sttStreamRef = useRef<MediaStream | null>(null);
  const sttNodeRef = useRef<AudioWorkletNode | null>(null);

  // SFX state
  const [sfxPrompt, setSfxPrompt] = useState(
    "Futuristic notification chime with soft reverb",
  );
  const [sfxDuration, setSfxDuration] = useState(2.5);

  // Shared upload for Changer / Isolator / Dubbing
  const [labFile, setLabFile] = useState<File | null>(null);
  const [targetVoiceId, setTargetVoiceId] = useState("voice_raju_in");
  const [dubTargetLang, setDubTargetLang] = useState("hi");

  useEffect(() => {
    fetch("/api/stt")
      .then((r) => r.json())
      .then((d) => setSttHistory(d.history ?? []))
      .catch(() => {});
    return () => {
      stopMicStt();
    };
  }, []);

  const stopMicStt = () => {
    if (sttWsRef.current) {
      sttWsRef.current.close(1000, "Stopped");
      sttWsRef.current = null;
    }
    if (sttStreamRef.current) {
      sttStreamRef.current.getTracks().forEach((t) => t.stop());
      sttStreamRef.current = null;
    }
    sttNodeRef.current?.disconnect();
    sttNodeRef.current = null;
    if (sttAudioCtxRef.current && sttAudioCtxRef.current.state !== "closed") {
      void sttAudioCtxRef.current.close().catch(() => {});
    }
    sttAudioCtxRef.current = null;
    setMicActive(false);
  };

  const startMicStt = async () => {
    setError(null);
    setLivePartial("");
    try {
      const tokenRes = await fetch("/api/stt/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: executionMode }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok) {
        throw new Error(formatApiError(tokenData, "Could not start live STT"));
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      sttStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      await ctx.resume();
      await ctx.audioWorklet.addModule("/worklets/pcm-capture-processor.js");
      sttAudioCtxRef.current = ctx;

      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}${tokenData.wsPath}`);
      sttWsRef.current = ws;

      ws.onopen = () => {
        setMicActive(true);
        const source = ctx.createMediaStreamSource(stream);
        const node = new AudioWorkletNode(ctx, "pcm-capture-processor");
        sttNodeRef.current = node;
        node.port.onmessage = ({ data }) => {
          if (data?.pcm16 && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                message_type: "input_audio_chunk",
                audio_base_64: arrayBufferToBase64(data.pcm16),
                commit: false,
                sample_rate: 16000,
              }),
            );
          }
        };
        source.connect(node);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            message_type?: string;
            text?: string;
            error?: string;
            is_demo?: boolean;
          };
          if (msg.message_type === "partial_transcript" && msg.text) {
            setLivePartial(msg.text);
          } else if (
            (msg.message_type === "committed_transcript" ||
              msg.message_type === "committed_transcript_with_timestamps") &&
            msg.text
          ) {
            setLivePartial("");
            setLiveCommitted((prev) => [{ text: msg.text!, isDemo: msg.is_demo }, ...prev]);
          } else if (msg.message_type === "error" || msg.message_type === "auth_error") {
            setError(msg.error || "Streaming STT error");
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        stopMicStt();
      };
    } catch (err) {
      stopMicStt();
      setError(err instanceof Error ? err.message : "Failed to start microphone STT");
    }
  };

  const commitMicStt = () => {
    if (sttWsRef.current?.readyState === WebSocket.OPEN) {
      sttWsRef.current.send(
        JSON.stringify({
          message_type: "input_audio_chunk",
          audio_base_64: "",
          commit: true,
          sample_rate: 16000,
        }),
      );
    }
  };

  const runStt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sttFile) return setError("Select an audio file to transcribe.");
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", sttFile);
      form.append("diarize", String(diarize));
      form.append("mode", executionMode);
      if (sttLang) form.append("languageCode", sttLang);
      const res = await fetch("/api/stt", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(formatApiError(data, "Transcription failed"));
      setSttHistory((prev) => [data.transcription, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transcription failed");
    } finally {
      setBusy(false);
    }
  };

  const runSfx = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/audio-lab/sound-effects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: sfxPrompt,
          durationSeconds: sfxDuration,
          mode: executionMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(formatApiError(data, "SFX failed"));
      setResultAudioUrl(data.generation.audioUrl);
      setResultMeta(
        `${data.generation.isDemo ? "DEMO MODE" : "LIVE"} · ${data.generation.notes ?? "Generated"}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "SFX failed");
    } finally {
      setBusy(false);
    }
  };

  const runUploadLab = async (
    endpoint: "/api/audio-lab/voice-changer" | "/api/audio-lab/voice-isolator" | "/api/audio-lab/dubbing",
  ) => {
    if (!labFile) return setError("Please choose an audio file first.");
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("audio", labFile);
      form.append("mode", executionMode);
      if (endpoint.includes("voice-changer")) form.append("voiceId", targetVoiceId);
      if (endpoint.includes("dubbing")) form.append("targetLang", dubTargetLang);
      const res = await fetch(endpoint, { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(formatApiError(data, "Audio processing failed"));
      setResultAudioUrl(data.generation.audioUrl);
      setResultMeta(
        `${data.generation.isDemo ? "DEMO MODE" : "LIVE"} · ${
          data.generation.translatedPreviewText ?? data.generation.notes ?? "Complete"
        }`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Processing failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Creative Audio Lab &amp; VoxForge STT
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Real-time &amp; file Speech-to-Text transcription with diarization, text-to-sound-effects, voice changer, voice isolator, and multilingual dubbing.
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

      <div className="flex flex-wrap gap-2 border-b border-zinc-800 pb-3">
        {[
          { id: "stt", label: "Speech-to-Text (Whisper)", icon: FileAudio },
          { id: "sfx", label: "Sound Effects", icon: Sparkles },
          { id: "voice-changer", label: "Voice Changer", icon: Wand2 },
          { id: "isolator", label: "Voice Isolator", icon: VolumeX },
          { id: "dubbing", label: "Dubbing", icon: Languages },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id as LabTab);
                setError(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition ${
                tab === t.id
                  ? "bg-cyan-500 text-zinc-950 font-semibold"
                  : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {tab === "stt" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-5">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">
                  Live Streaming Mic STT (WebSocket /ws/stt)
                </h2>
                <span className="text-[11px] text-zinc-400">
                  {executionMode === "live" ? "VoxForge faster-whisper" : "Demo Mode"}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {!micActive ? (
                  <button
                    type="button"
                    onClick={() => void startMicStt()}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    Start Live Microphone
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={commitMicStt}
                      className="rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-cyan-400"
                    >
                      Commit &amp; Transcribe Segment
                    </button>
                    <button
                      type="button"
                      onClick={stopMicStt}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-400"
                    >
                      <MicOff className="h-3.5 w-3.5" />
                      Stop Mic
                    </button>
                  </>
                )}
              </div>
              {livePartial && (
                <div className="rounded border border-dashed border-cyan-500/40 bg-cyan-500/5 px-3 py-2 text-xs italic text-cyan-200">
                  Partial: {livePartial}
                </div>
              )}
              {liveCommitted.length > 0 && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {liveCommitted.map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200"
                    >
                      {item.isDemo ? "[Demo] " : ""}
                      {item.text}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form
              onSubmit={runStt}
              className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4 h-fit"
            >
              <h2 className="text-base font-semibold text-white">
                Transcribe Audio File
              </h2>
            <input
              type="file"
              accept="audio/*,video/*"
              onChange={(e) => setSttFile(e.target.files?.[0] ?? null)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-300"
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                value={sttLang}
                onChange={(e) => setSttLang(e.target.value)}
                placeholder="Language ISO (optional, e.g. en, hi)"
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={diarize}
                  onChange={(e) => setDiarize(e.target.checked)}
                  className="accent-cyan-400"
                />
                Enable Speaker Diarization
              </label>
            </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Transcribe
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
            <h2 className="text-base font-semibold text-white">
              Recent Transcripts
            </h2>
            {sttHistory.length === 0 ? (
              <p className="text-xs text-zinc-500">
                Upload an audio file to inspect word-level timestamps &amp; speaker labels.
              </p>
            ) : (
              <div className="space-y-3">
                {sttHistory.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-zinc-400">
                      <span className="font-medium text-zinc-200">
                        {item.sourceFileName}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          item.isDemo
                            ? "bg-amber-500/15 text-amber-300"
                            : "bg-emerald-500/15 text-emerald-300"
                        }`}
                      >
                        {item.isDemo ? "DEMO STT" : item.provider}
                      </span>
                    </div>
                    <p className="text-zinc-200 leading-relaxed">{item.fullText}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "sfx" && (
        <form
          onSubmit={runSfx}
          className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4 max-w-2xl"
        >
          <h2 className="text-base font-semibold text-white">
            Text-to-Sound-Effects
          </h2>
          <input
            required
            value={sfxPrompt}
            onChange={(e) => setSfxPrompt(e.target.value)}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            placeholder="Describe the sound effect..."
          />
          <div>
            <div className="flex justify-between text-xs text-zinc-400">
              <span>Duration</span>
              <span>{sfxDuration}s</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={10}
              step={0.5}
              value={sfxDuration}
              onChange={(e) => setSfxDuration(Number(e.target.value))}
              className="mt-1 w-full accent-cyan-400"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Generate Sound Effect
          </button>
        </form>
      )}

      {(tab === "voice-changer" || tab === "isolator" || tab === "dubbing") && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4 max-w-2xl">
          <h2 className="text-base font-semibold text-white capitalize">
            {tab.replace("-", " ")}
          </h2>
          <input
            type="file"
            accept="audio/*,video/*"
            onChange={(e) => setLabFile(e.target.files?.[0] ?? null)}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-300"
          />

          {tab === "voice-changer" && (
            <select
              value={targetVoiceId}
              onChange={(e) => setTargetVoiceId(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            >
              <option value="voice_anika_in">Anika — Customer Care (India)</option>
              <option value="voice_raju_in">Raju — Natural Conversationalist</option>
              <option value="voice_george_uk">George — Studio Narrator</option>
            </select>
          )}

          {tab === "dubbing" && (
            <select
              value={dubTargetLang}
              onChange={(e) => setDubTargetLang(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            >
              <option value="hi">Hindi (hi)</option>
              <option value="ta">Tamil (ta)</option>
              <option value="te">Telugu (te)</option>
              <option value="es">Spanish (es)</option>
              <option value="fr">French (fr)</option>
              <option value="de">German (de)</option>
            </select>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runUploadLab(
                tab === "voice-changer"
                  ? "/api/audio-lab/voice-changer"
                  : tab === "isolator"
                    ? "/api/audio-lab/voice-isolator"
                    : "/api/audio-lab/dubbing",
              )
            }
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Run {tab.replace("-", " ")}
          </button>
        </div>
      )}

      {resultAudioUrl && tab !== "stt" && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 max-w-2xl space-y-2">
          <div className="text-xs font-medium text-cyan-300">{resultMeta}</div>
          <audio controls autoPlay src={resultAudioUrl} className="w-full" />
        </div>
      )}
    </div>
  );
}
