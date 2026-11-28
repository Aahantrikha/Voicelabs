"use client";

import React, { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  FlaskConical,
  Hand,
  Loader2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Save,
  Send,
  ShieldAlert,
} from "lucide-react";
import { LiveWaveform } from "@/components/LiveWaveform";
import { ReactiveOrb } from "@/components/ReactiveOrb";
import {
  BrowserAgentSession,
  runMicrophoneHardwareTest,
  runSpeakerHardwareTest,
  type AgentEventLog,
  type AgentMode,
  type AudioTelemetry,
  type PipelineSubsystemState,
  type SessionStatus,
  type TranscriptItem,
} from "@/lib/audio/browserAgentSession";

interface ToolRef {
  id: string;
  name: string;
  type: string;
}

interface DocRef {
  id: string;
  name: string;
}

interface VoiceRef {
  id: string;
  name: string;
  provider?: string;
  externalVoiceId?: string | null;
}

interface ServiceReadiness {
  stt: boolean;
  tts: boolean;
  llm: boolean;
  voice: boolean;
  allReady: boolean;
  offlineMode: boolean;
  residency: string;
}

interface AgentDetail {
  id: string;
  name: string;
  language: string;
  version: number;
  firstMessage: string;
  systemPrompt: string;
  llmProvider: string;
  llmModel: string;
  temperature: number;
  ttsProvider: string;
  ttsModelId: string;
  voiceId: string | null;
  asrProvider: string;
  turnTimeoutSecs: number;
  guardrailsJson: string;
  toolLinks: Array<{ toolId: string; tool: ToolRef }>;
  knowledgeLinks: Array<{ documentId: string; document: DocRef }>;
  evalRuns: Array<{
    id: string;
    scenarioName: string;
    passed: boolean;
    score: number;
    rationale: string | null;
    createdAt: string;
  }>;
}

export default function AgentStudioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [agent, setAgent] = useState<AgentDetail | null>(null);
  const [allVoices, setAllVoices] = useState<VoiceRef[]>([]);
  const [allTools, setAllTools] = useState<ToolRef[]>([]);
  const [allDocs, setAllDocs] = useState<DocRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [rightTab, setRightTab] = useState<"config" | "simulate" | "events">(
    "config",
  );

  // Editable config fields
  const [firstMessage, setFirstMessage] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [llmProvider, setLlmProvider] = useState("voxforge-llm");
  const [llmModel, setLlmModel] = useState("qwen3-1.7b-q4_k_m");
  const [ttsProvider, setTtsProvider] = useState("voxforge-tts");
  const [voiceId, setVoiceId] = useState("");
  const [ttsModelId, setTtsModelId] = useState("kokoro-82m-onnx-fp32");
  const [asrProvider, setAsrProvider] = useState("voxforge-stt");
  const [temperature, setTemperature] = useState(0.5);
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [promptInjectionEnabled, setPromptInjectionEnabled] = useState(true);
  const [customBlockTerms, setCustomBlockTerms] = useState(
    "investment, stock, crypto, portfolio allocation",
  );
  const [saving, setSaving] = useState(false);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);
  const [services, setServices] = useState<ServiceReadiness | null>(null);

  // Live session state
  const sessionRef = useRef<BrowserAgentSession | null>(null);
  const [executionMode, setExecutionMode] = useState<"live" | "demo">("live");
  const [status, setStatus] = useState<SessionStatus>("idle");
  const [mode, setMode] = useState<AgentMode>("listening");
  const [muted, setMuted] = useState(false);
  const [volumes, setVolumes] = useState({ input: 0, output: 0 });
  const [transcript, setTranscript] = useState<TranscriptItem[]>([]);
  const [tentativeStt, setTentativeStt] = useState<string>("");
  const [latencyStats, setLatencyStats] = useState<{
    ttfaMs?: number;
    turnLatencyMs?: number;
    ttsFirstAudioMs?: number;
    llmFirstTokenMs?: number;
    llmTotalMs?: number;
    toolLatencyMs?: number;
    sttLatencyMs?: number;
    ttsProvider?: string;
    llmProvider?: string;
    sttProvider?: string;
    isDemo?: boolean;
  } | null>(null);
  const [events, setEvents] = useState<AgentEventLog[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [guardrailAlert, setGuardrailAlert] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [pipelineState, setPipelineState] = useState<PipelineSubsystemState>({
    ws: "idle",
    stt: "idle",
    llm: "idle",
    tts: "idle",
  });
  const [audioTelemetry, setAudioTelemetry] = useState<AudioTelemetry | null>(null);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [speakerDevices, setSpeakerDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>("");
  const [selectedSpeakerId, setSelectedSpeakerId] = useState<string>("");
  const [hardwareTestMsg, setHardwareTestMsg] = useState<string | null>(null);
  const [testingHardware, setTestingHardware] = useState<"mic" | "speaker" | null>(null);

  const refreshDevices = async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      setMicDevices(devs.filter((d) => d.kind === "audioinput"));
      setSpeakerDevices(devs.filter((d) => d.kind === "audiooutput"));
    } catch {
      // Ignore if enumerateDevices blocked before permission
    }
  };

  // Simulation state
  const [simPrompt, setSimPrompt] = useState(
    "What is the return policy and refund timeline? Also check order ORD-7788.",
  );
  const [simKeywords, setSimKeywords] = useState("14 days, ORD-7788");
  const [simRunning, setSimRunning] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<Array<{ role: string; text: string }>>(
    [],
  );

  const loadAll = async () => {
    setLoading(true);
    const [aRes, vRes, tRes, kRes, meRes] = await Promise.all([
      fetch(`/api/agents/${id}`).then((r) => r.json()),
      fetch("/api/voices").then((r) => r.json()),
      fetch("/api/tools").then((r) => r.json()),
      fetch("/api/knowledge-base").then((r) => r.json()),
      fetch("/api/auth/me").then((r) => r.json()),
    ]);
    if (meRes.services) {
      setServices(meRes.services);
    }
    if (aRes.agent) {
      const ag: AgentDetail = aRes.agent;
      setAgent(ag);
      setFirstMessage(ag.firstMessage);
      setSystemPrompt(ag.systemPrompt);
      setLlmProvider(
        ag.llmProvider === "demo"
          ? "demo"
          : ag.llmProvider === "auto"
            ? "auto"
            : "voxforge-llm",
      );
      setLlmModel(
        ag.llmModel?.startsWith("qwen") ? ag.llmModel : "qwen3-1.7b-q4_k_m",
      );
      setTtsProvider(
        ag.ttsProvider === "demo"
          ? "demo"
          : ag.ttsProvider === "auto"
            ? "auto"
            : "voxforge-tts",
      );
      setVoiceId(ag.voiceId ?? "");
      setTtsModelId(
        ag.ttsModelId?.startsWith("kokoro")
          ? ag.ttsModelId
          : "kokoro-82m-onnx-fp32",
      );
      setAsrProvider(
        ag.asrProvider === "browser_demo" || ag.asrProvider === "whisper"
          ? ag.asrProvider
          : "voxforge-stt",
      );
      setTemperature(ag.temperature);
      setSelectedToolIds(ag.toolLinks.map((l) => l.toolId));
      setSelectedDocIds(ag.knowledgeLinks.map((l) => l.documentId));
      try {
        const g = JSON.parse(ag.guardrailsJson);
        setPromptInjectionEnabled(g.promptInjection?.isEnabled ?? true);
        if (g.custom?.[0]?.prompt) setCustomBlockTerms(g.custom[0].prompt);
      } catch {
        // default
      }
    }
    setAllVoices(vRes.voices ?? []);
    setAllTools(tRes.tools ?? []);
    setAllDocs(kRes.documents ?? []);
    setLoading(false);
  };

  useEffect(() => {
    void loadAll();
    void refreshDevices();
    return () => {
      void sessionRef.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveBanner(null);
    const guardrailsJson = JSON.stringify({
      version: "1",
      focus: { isEnabled: true },
      promptInjection: { isEnabled: promptInjectionEnabled },
      custom: [
        {
          name: "Custom Policy Guardrail",
          isEnabled: Boolean(customBlockTerms.trim()),
          prompt: customBlockTerms,
          triggerAction: "block_and_refuse",
        },
      ],
    });
    const res = await fetch(`/api/agents/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firstMessage,
        systemPrompt,
        llmProvider,
        llmModel,
        ttsProvider,
        voiceId: voiceId || null,
        ttsModelId,
        asrProvider,
        temperature,
        guardrailsJson,
        toolIds: selectedToolIds,
        knowledgeDocIds: selectedDocIds,
      }),
    });
    setSaving(false);
    if (res.ok) {
      setSaveBanner("Saved agent configuration.");
      await loadAll();
    }
  };

  const startLiveSession = async () => {
    setTranscript([]);
    setTentativeStt("");
    setLatencyStats(null);
    setEvents([]);
    setGuardrailAlert(null);
    setSessionError(null);

    const tokenRes = await fetch(`/api/agents/${id}/session-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: executionMode }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok) {
      const missing = Array.isArray(tokenData.missingEnvVars) && tokenData.missingEnvVars.length
        ? ` Offline/missing services: ${tokenData.missingEnvVars.join(", ")}`
        : "";
      setSessionError(`${tokenData.error || "Could not start voice session."}${missing}`);
      setStatus("error");
      return;
    }

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}${tokenData.wsPath}`;

    const session = new BrowserAgentSession({
      onStatus: setStatus,
      onMode: setMode,
      onTranscript: (item) => {
        setTentativeStt("");
        setTranscript((prev) => [...prev, item]);
      },
      onTentativeTranscript: (text) => setTentativeStt(text),
      onLatency: (metrics) =>
        setLatencyStats((prev) => ({ ...(prev ?? {}), ...metrics })),
      onEventLog: (entry) =>
        setEvents((prev) => [entry, ...prev].slice(0, 60)),
      onVolume: (input, output) => setVolumes({ input, output }),
      onPipelineState: setPipelineState,
      onAudioTelemetry: setAudioTelemetry,
      onGuardrail: (detail) =>
        setGuardrailAlert(`${detail.ruleName}: ${detail.reason}`),
      onError: (msg) => setSessionError(msg),
      clientTools: {
        get_browser_context: async () => ({
          language: navigator.language,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          origin: window.location.origin,
          online: navigator.onLine,
        }),
        ...(executionMode === "demo"
          ? {
              lookup_order_status: async (params) => ({
                order_id: params.order_id ?? "ORD-1042",
                status: "[Demo Sample Tool] Dispatched via BlueDart",
                eta: "Today 6:00 PM IST",
                refund_eligible: true,
              }),
            }
          : {}),
      },
    });
    sessionRef.current = session;
    await session.start({
      wsUrl,
      enableMic: true,
      micDeviceId: selectedMicId || undefined,
      speakerDeviceId: selectedSpeakerId || undefined,
      mode: executionMode,
      language: agent?.language || "en-IN",
      enableBrowserDemoDictation:
        executionMode === "demo" || asrProvider === "browser_demo",
    });
    void refreshDevices();
  };

  const handleTestMic = async () => {
    setTestingHardware("mic");
    setHardwareTestMsg("Listening to physical microphone for 3.5s — please speak...");
    setSessionError(null);
    try {
      const res = await runMicrophoneHardwareTest(
        selectedMicId || undefined,
        3500,
        (rms) => setVolumes((v) => ({ ...v, input: rms })),
      );
      await refreshDevices();
      setHardwareTestMsg(
        res.peakRms > 0.02
          ? `Mic OK (${res.trackLabel}, ${res.sampleRate}Hz -> 16kHz PCM16, peak=${(res.peakRms * 100).toFixed(0)}%).`
          : `Mic opened (${res.trackLabel}, ${res.sampleRate}Hz) but peak input was very quiet (${(res.peakRms * 100).toFixed(1)}%). Check mute/gain.`,
      );
    } catch (err) {
      setHardwareTestMsg(
        `Mic test failed: ${err instanceof Error ? err.message : "Permission denied or no microphone"}`,
      );
    } finally {
      setTestingHardware(null);
    }
  };

  const handleTestSpeaker = async () => {
    setTestingHardware("speaker");
    setHardwareTestMsg("Playing test chime to output device...");
    setSessionError(null);
    try {
      const res = await runSpeakerHardwareTest(
        selectedSpeakerId || undefined,
        (lvl) => setVolumes((v) => ({ ...v, output: lvl })),
      );
      setHardwareTestMsg(`Speaker chime played (${res.sampleRate}Hz). Confirm you heard 3 tones.`);
    } catch (err) {
      setHardwareTestMsg(
        `Speaker test failed: ${err instanceof Error ? err.message : "AudioContext blocked"}`,
      );
    } finally {
      setTestingHardware(null);
    }
  };

  const stopLiveSession = async () => {
    await sessionRef.current?.stop();
    sessionRef.current = null;
  };

  const sendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    sessionRef.current?.sendTextMessage(chatInput.trim());
    setChatInput("");
  };

  const runSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimRunning(true);
    setSimError(null);
    const messages = simPrompt
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const expectedKeywords = simKeywords
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const res = await fetch(`/api/agents/${id}/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenarioName: "Studio Simulation",
        messages,
        expectedKeywords,
        mode: executionMode,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const missing = Array.isArray(data.missingEnvVars) && data.missingEnvVars.length
        ? ` Missing: ${data.missingEnvVars.join(", ")}`
        : "";
      setSimError(`${data.error || "Simulation failed"}${missing}`);
    } else {
      setSimResult(data.transcript ?? []);
    }
    setSimRunning(false);
    await loadAll();
  };

  if (loading) {
    return <p className="text-sm text-zinc-400">Loading Agent Studio...</p>;
  }
  if (!agent) {
    return <p className="text-sm text-red-400">Agent not found.</p>;
  }

  const isLive = status === "connected" || status === "connecting";

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/agents"
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-400 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-white">{agent.name}</h1>
            <p className="text-xs text-zinc-400">
              Real-Time WebSocket Voice &amp; Chat Orchestrator · Version {agent.version}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-xs">
            <button
              type="button"
              disabled={isLive}
              onClick={() => {
                setExecutionMode("live");
                setSessionError(null);
              }}
              className={`rounded-md px-3 py-1 font-semibold transition disabled:opacity-60 ${
                executionMode === "live"
                  ? "bg-emerald-500 text-zinc-950"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Live Mode
            </button>
            <button
              type="button"
              disabled={isLive}
              onClick={() => {
                setExecutionMode("demo");
                setSessionError(null);
              }}
              className={`rounded-md px-3 py-1 font-semibold transition disabled:opacity-60 ${
                executionMode === "demo"
                  ? "bg-amber-500 text-zinc-950"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Demo Mode
            </button>
          </div>
          {services && (
            <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-400">
              STT: {services.stt ? "Online" : "Off"} · LLM:{" "}
              {services.llm ? "Online" : "Off"} · TTS:{" "}
              {services.tts ? "Online" : "Off"}
            </span>
          )}
          <span className="rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1 text-xs capitalize text-zinc-300">
            Session: {status}
            {status === "connected"
              ? ` · ${
                  mode === "talking"
                    ? "Speaking"
                    : mode === "thinking"
                      ? "Generating response"
                      : mode === "processing"
                        ? "Processing"
                        : mode === "interrupted"
                          ? "Interrupted"
                          : "Listening"
                }`
              : ""}
          </span>
        </div>
      </div>

      {/* Distinct Subsystem Readiness & Live State Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-2 text-[11px] text-zinc-400">
        <div className="flex flex-wrap items-center gap-2">
          {[
            ["WebSocket", pipelineState.ws],
            ["STT", pipelineState.stt],
            ["LLM", pipelineState.llm],
            ["TTS", pipelineState.tts],
          ].map(([label, st]) => (
            <span
              key={label}
              className={`rounded-md border px-2 py-0.5 font-mono ${
                st === "connected" || st === "streaming" || st === "generating" || st === "transcribing" || st === "listening"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : st === "error"
                    ? "border-red-500/40 bg-red-500/10 text-red-300"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400"
              }`}
            >
              {label}: {st}
            </span>
          ))}
        </div>
        {audioTelemetry && (
          <span className="font-mono text-zinc-400">
            AudioCtx: {audioTelemetry.audioCtxState} ({audioTelemetry.sampleRate}Hz) · RX: {audioTelemetry.audioChunksReceived} chunks ({Math.round(audioTelemetry.audioBytesReceived / 1024)}KB)
          </span>
        )}
      </div>

      {sessionError && (
        <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
          <ShieldAlert className="h-4 w-4 shrink-0 text-red-400" />
          <span>{sessionError}</span>
        </div>
      )}

      {guardrailAlert && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{guardrailAlert}</span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Live Voice Conversation Stage */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 flex flex-col justify-between gap-4 lg:col-span-6 min-h-[600px]">
          <div className="flex flex-col items-center border-b border-zinc-800 pb-4">
            <ReactiveOrb
              mode={mode}
              inputVolume={volumes.input}
              outputVolume={volumes.output}
              active={status === "connected"}
            />

            <div className="mt-3 grid w-full max-w-md grid-cols-2 gap-3 text-center text-[11px] text-zinc-500">
              <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-2 space-y-1.5">
                <LiveWaveform level={volumes.input} bars={14} colorClass="bg-emerald-400" />
                <div className="flex items-center justify-between text-zinc-300">
                  <span>Mic Input</span>
                  <span className="font-mono">{Math.round(volumes.input * 100)}%</span>
                </div>
                <select
                  disabled={isLive}
                  value={selectedMicId}
                  onChange={(e) => setSelectedMicId(e.target.value)}
                  className="w-full rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-[10px] text-zinc-300"
                >
                  <option value="">Default Microphone</option>
                  {micDevices.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={isLive || testingHardware !== null}
                  onClick={() => void handleTestMic()}
                  className="w-full rounded border border-emerald-500/30 bg-emerald-500/10 py-1 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  {testingHardware === "mic" ? "Listening (3.5s)..." : "Test Mic"}
                </button>
              </div>
              <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-2 space-y-1.5">
                <LiveWaveform level={volumes.output} bars={14} colorClass="bg-cyan-400" />
                <div className="flex items-center justify-between text-zinc-300">
                  <span>Agent Output</span>
                  <span className="font-mono">{Math.round(volumes.output * 100)}%</span>
                </div>
                <select
                  disabled={isLive}
                  value={selectedSpeakerId}
                  onChange={(e) => setSelectedSpeakerId(e.target.value)}
                  className="w-full rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-[10px] text-zinc-300"
                >
                  <option value="">Default Speaker / Headphones</option>
                  {speakerDevices.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Speaker ${i + 1}`}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={isLive || testingHardware !== null}
                  onClick={() => void handleTestSpeaker()}
                  className="w-full rounded border border-cyan-500/30 bg-cyan-500/10 py-1 text-[10px] font-medium text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
                >
                  {testingHardware === "speaker" ? "Playing Chime..." : "Test Speaker"}
                </button>
              </div>
            </div>
            {hardwareTestMsg && (
              <div className="mt-2 rounded border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-[11px] text-zinc-300">
                {hardwareTestMsg}
              </div>
            )}

            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {!isLive ? (
                <button
                  type="button"
                  onClick={() => void startLiveSession()}
                  className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-zinc-950 ${
                    executionMode === "live"
                      ? "bg-emerald-500 hover:bg-emerald-400"
                      : "bg-amber-500 hover:bg-amber-400"
                  }`}
                >
                  <Phone className="h-4 w-4" />
                  {executionMode === "live"
                    ? "Start Live Conversation"
                    : "Start Demo Session"}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !muted;
                      setMuted(next);
                      sessionRef.current?.setMuted(next);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200"
                  >
                    {muted ? <MicOff className="h-3.5 w-3.5 text-red-400" /> : <Mic className="h-3.5 w-3.5 text-emerald-400" />}
                    {muted ? "Unmute" : "Mute"}
                  </button>
                  <button
                    type="button"
                    onClick={() => sessionRef.current?.sendInterrupt()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-300"
                  >
                    <Hand className="h-3.5 w-3.5" />
                    Interrupt (Barge-In)
                  </button>
                  <button
                    type="button"
                    onClick={() => void stopLiveSession()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-500 px-3 py-2 text-xs font-semibold text-white hover:bg-red-400"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    End Call
                  </button>
                </>
              )}
            </div>
          </div>

          {latencyStats && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-[11px] text-zinc-400">
              <span>
                TTFA: <strong className="text-cyan-300">{latencyStats.ttfaMs ?? "--"}ms</strong> ·
                LLM 1st Tok: <strong className="text-zinc-200">{latencyStats.llmFirstTokenMs ?? "--"}ms</strong> ·
                Tool: <strong className="text-zinc-200">{latencyStats.toolLatencyMs ?? 0}ms</strong> ·
                TTS 1st Audio: <strong className="text-zinc-200">{latencyStats.ttsFirstAudioMs ?? "--"}ms</strong>
              </span>
              <span>
                LLM: {latencyStats.llmProvider ?? "--"} · TTS: {latencyStats.ttsProvider ?? "--"} · STT: {latencyStats.sttProvider ?? "--"}
              </span>
            </div>
          )}

          {/* Live Transcript */}
          <div className="flex-1 overflow-y-auto space-y-2.5 max-h-64 pr-1">
            {tentativeStt && (
              <div className="rounded-lg border border-dashed border-cyan-500/40 bg-cyan-500/5 px-3 py-1.5 text-xs italic text-cyan-200">
                Listening: {tentativeStt}
              </div>
            )}
            {transcript.length === 0 ? (
              <p className="text-center text-xs text-zinc-500 py-8">
                Start a voice session above, then speak or send a message below to test RAG, tool calls (e.g. &ldquo;check order ORD-1042&rdquo;), or guardrails.
              </p>
            ) : (
              transcript.map((item) => (
                <div
                  key={item.id}
                  className={`rounded-lg px-3 py-2 text-xs ${
                    item.role === "user"
                      ? "ml-8 bg-cyan-500/15 text-cyan-100 border border-cyan-500/30"
                      : item.role === "tool"
                        ? "bg-zinc-950 text-amber-300 border border-zinc-800 font-mono"
                        : "mr-8 bg-zinc-800/80 text-zinc-100"
                  }`}
                >
                  <div className="mb-0.5 flex justify-between text-[10px] uppercase text-zinc-400">
                    <span>{item.role}</span>
                    <span>{item.ts}</span>
                  </div>
                  <p>{item.text}</p>
                </div>
              ))
            )}
          </div>

          {/* Text Turn Input */}
          <form onSubmit={sendChat} className="flex gap-2 border-t border-zinc-800 pt-3">
            <input
              disabled={status !== "connected"}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={
                status === "connected"
                  ? "Type a message (or ask about ORD-1042, return policy, human agent)..."
                  : "Start session to send messages..."
              }
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={status !== "connected" || !chatInput.trim()}
              className="rounded-lg bg-cyan-500 px-3 py-2 text-zinc-950 disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>

        {/* Right: Configuration, Simulation, Wire Events */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 lg:col-span-6 space-y-4">
          <div className="flex gap-2 border-b border-zinc-800 pb-3">
            {[
              ["config", "Configuration"],
              ["simulate", "Simulate & Eval"],
              ["events", `Wire Events (${events.length})`],
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setRightTab(k as typeof rightTab)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  rightTab === k
                    ? "bg-zinc-800 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {rightTab === "config" && (
            <form onSubmit={handleSave} className="space-y-3.5 text-xs">
              {saveBanner && (
                <div className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-300">
                  {saveBanner}
                </div>
              )}

              <div>
                <label className="text-zinc-400">First Message</label>
                <input
                  value={firstMessage}
                  onChange={(e) => setFirstMessage(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="text-zinc-400">System Instructions</label>
                <textarea
                  rows={4}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-white"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-zinc-400">LLM Provider</label>
                  <select
                    value={llmProvider}
                    onChange={(e) => {
                      const p = e.target.value;
                      setLlmProvider(p);
                      if (p === "voxforge-llm" || p === "auto") {
                        setLlmModel("qwen3-1.7b-q4_k_m");
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-2 text-white"
                  >
                    <option value="auto">Auto (Self-Hosted VoxForge)</option>
                    <option value="voxforge-llm">VoxForge Qwen3 Local</option>
                    <option value="demo">Demo Simulator</option>
                  </select>
                </div>
                <div>
                  <label className="text-zinc-400">LLM Model</label>
                  <select
                    value={llmModel}
                    onChange={(e) => setLlmModel(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-2 text-white"
                  >
                    <option value="qwen3-1.7b-q4_k_m">qwen3-1.7b-q4_k_m</option>
                    <option value="qwen3-0.6b-q4_k_m">qwen3-0.6b-q4_k_m</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="text-zinc-400">TTS Provider &amp; Voice</label>
                  <select
                    value={voiceId}
                    onChange={(e) => setVoiceId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-2 text-white"
                  >
                    {allVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}{v.externalVoiceId ? " (Self-Hosted)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-zinc-400">TTS Model</label>
                  <select
                    value={ttsModelId}
                    onChange={(e) => setTtsModelId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-2 text-white"
                  >
                    <option value="kokoro-82m-onnx-fp32">kokoro-82m-onnx-fp32</option>
                    <option value="kokoro-82m-onnx-int8">kokoro-82m-onnx-int8</option>
                  </select>
                </div>
                <div>
                  <label className="text-zinc-400">Speech Recognition (STT)</label>
                  <select
                    value={asrProvider}
                    onChange={(e) => setAsrProvider(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-2 text-white"
                  >
                    <option value="voxforge-stt">VoxForge faster-whisper</option>
                    <option value="whisper">Whisper Compatible</option>
                    <option value="browser_demo">Browser Demo Dictation</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 pt-1">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                  <div className="font-semibold text-zinc-300 mb-2">Attached Tools</div>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto">
                    {allTools.map((t) => (
                      <label key={t.id} className="flex items-center gap-2 text-zinc-300">
                        <input
                          type="checkbox"
                          checked={selectedToolIds.includes(t.id)}
                          onChange={(e) =>
                            setSelectedToolIds((prev) =>
                              e.target.checked
                                ? [...prev, t.id]
                                : prev.filter((x) => x !== t.id),
                            )
                          }
                          className="accent-cyan-400"
                        />
                        <span>{t.name}</span>
                        <span className="text-[10px] text-zinc-500">({t.type})</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                  <div className="font-semibold text-zinc-300 mb-2">Knowledge Base</div>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto">
                    {allDocs.map((d) => (
                      <label key={d.id} className="flex items-center gap-2 text-zinc-300">
                        <input
                          type="checkbox"
                          checked={selectedDocIds.includes(d.id)}
                          onChange={(e) =>
                            setSelectedDocIds((prev) =>
                              e.target.checked
                                ? [...prev, d.id]
                                : prev.filter((x) => x !== d.id),
                            )
                          }
                          className="accent-cyan-400"
                        />
                        <span className="truncate">{d.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 space-y-2">
                <label className="flex items-center justify-between text-zinc-300">
                  <span>Prompt Injection Protection</span>
                  <input
                    type="checkbox"
                    checked={promptInjectionEnabled}
                    onChange={(e) => setPromptInjectionEnabled(e.target.checked)}
                    className="accent-cyan-400"
                  />
                </label>
                <div>
                  <label className="text-zinc-400">
                    Blocked Output Policy Terms (comma-separated)
                  </label>
                  <input
                    value={customBlockTerms}
                    onChange={(e) => setCustomBlockTerms(e.target.value)}
                    className="mt-1 w-full rounded border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-cyan-400"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save Agent Configuration
              </button>
            </form>
          )}

          {rightTab === "simulate" && (
            <div className="space-y-4 text-xs">
              <form onSubmit={runSimulation} className="space-y-3">
                <div>
                  <label className="text-zinc-400">
                    Simulated User Turns (one turn per line)
                  </label>
                  <textarea
                    rows={3}
                    value={simPrompt}
                    onChange={(e) => setSimPrompt(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-white"
                  />
                </div>
                <div>
                  <label className="text-zinc-400">
                    Expected Keywords (comma-separated assertions)
                  </label>
                  <input
                    value={simKeywords}
                    onChange={(e) => setSimKeywords(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-white"
                  />
                </div>
                {simError && (
                  <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                    {simError}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={simRunning}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 font-semibold text-white hover:bg-indigo-400"
                >
                  {simRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FlaskConical className="h-3.5 w-3.5" />}
                  Run Evaluation ({executionMode === "live" ? "Live Mode" : "Demo Mode"})
                </button>
              </form>

              {simResult.length > 0 && (
                <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3 max-h-56 overflow-y-auto">
                  {simResult.map((t, i) => (
                    <div key={i}>
                      <span className="font-semibold uppercase text-cyan-400">
                        {t.role}:{" "}
                      </span>
                      <span className="text-zinc-200">{t.text}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="font-semibold text-zinc-400">Recent Evaluation Runs</div>
                {agent.evalRuns.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950 px-3 py-2"
                  >
                    <span className="text-zinc-300">{ev.scenarioName}</span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        ev.passed
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-red-500/15 text-red-300"
                      }`}
                    >
                      {ev.passed ? "PASS" : "FAIL"} ({Math.round(ev.score * 100)}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {rightTab === "events" && (
            <div className="max-h-[480px] overflow-y-auto space-y-1.5 font-mono text-[11px]">
              {events.length === 0 ? (
                <p className="text-zinc-500">
                  Start a live session to inspect real-time WebSocket frames.
                </p>
              ) : (
                events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"
                  >
                    <span className="text-zinc-500">[{ev.ts}] </span>
                    <span className="text-cyan-400">{ev.type}</span>
                    <span className="text-zinc-300"> — {ev.summary}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
