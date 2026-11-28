"use client";

export type SessionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "disconnecting"
  | "disconnected"
  | "error";

export type AgentMode =
  | "listening"
  | "processing"
  | "thinking"
  | "talking"
  | "interrupted";

export interface PipelineSubsystemState {
  ws: "idle" | "connecting" | "connected" | "disconnected" | "error";
  stt: "idle" | "listening" | "transcribing" | "ready" | "error";
  llm: "idle" | "generating" | "ready" | "error";
  tts: "idle" | "streaming" | "ready" | "error";
}

export interface AudioTelemetry {
  sampleRate: number;
  audioCtxState: string;
  micLabel?: string;
  speakerLabel?: string;
  audioChunksReceived: number;
  audioBytesReceived: number;
}

export interface AgentEventLog {
  id: string;
  ts: string;
  type: string;
  summary: string;
}

export interface TranscriptItem {
  id: string;
  role: "user" | "agent" | "tool" | "system";
  text: string;
  ts: string;
  interrupted?: boolean;
}

export interface BrowserAgentCallbacks {
  onStatus?: (status: SessionStatus) => void;
  onMode?: (mode: AgentMode) => void;
  onTranscript?: (item: TranscriptItem) => void;
  onTentativeTranscript?: (text: string) => void;
  onLatency?: (metrics: {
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
  }) => void;
  onEventLog?: (entry: AgentEventLog) => void;
  onVolume?: (inputVol: number, outputVol: number) => void;
  onPipelineState?: (state: PipelineSubsystemState) => void;
  onAudioTelemetry?: (telemetry: AudioTelemetry) => void;
  onGuardrail?: (detail: { ruleName?: string; reason?: string }) => void;
  onError?: (message: string) => void;
  clientTools?: Record<
    string,
    (params: Record<string, unknown>) => Promise<unknown> | unknown
  >;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export class BrowserAgentSession {
  private ws: WebSocket | null = null;
  private audioCtx: AudioContext | null = null;
  private captureNode: AudioWorkletNode | null = null;
  private playbackNode: AudioWorkletNode | null = null;
  private gainNode: GainNode | null = null;
  private micStream: MediaStream | null = null;
  private lastInterruptId = 0;
  private muted = false;
  private inputVol = 0;
  private outputVol = 0;
  private volTimer: ReturnType<typeof setInterval> | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private manualStop = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private speechRecognition: { stop?: () => void } | null = null;
  private audioChunksReceived = 0;
  private audioBytesReceived = 0;
  private pipelineState: PipelineSubsystemState = {
    ws: "idle",
    stt: "idle",
    llm: "idle",
    tts: "idle",
  };
  private lastOptions: {
    wsUrl: string;
    dynamicVariables?: Record<string, string>;
    enableMic?: boolean;
    micDeviceId?: string;
    speakerDeviceId?: string;
    mode?: "live" | "demo" | "auto";
    language?: string;
    enableBrowserDemoDictation?: boolean;
  } | null = null;

  constructor(private callbacks: BrowserAgentCallbacks) {}

  private updatePipeline(patch: Partial<PipelineSubsystemState>) {
    this.pipelineState = { ...this.pipelineState, ...patch };
    this.callbacks.onPipelineState?.(this.pipelineState);
  }

  private emitTelemetry(extra?: { micLabel?: string; speakerLabel?: string }) {
    this.callbacks.onAudioTelemetry?.({
      sampleRate: this.audioCtx?.sampleRate ?? 0,
      audioCtxState: this.audioCtx?.state ?? "closed",
      audioChunksReceived: this.audioChunksReceived,
      audioBytesReceived: this.audioBytesReceived,
      ...extra,
    });
  }

  private logEvent(type: string, summary: string) {
    this.callbacks.onEventLog?.({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toLocaleTimeString(),
      type,
      summary,
    });
  }

  private cleanupMedia() {
    if (this.volTimer) {
      clearInterval(this.volTimer);
      this.volTimer = null;
    }
    if (this.speechRecognition?.stop) {
      try {
        this.speechRecognition.stop();
      } catch {
        // ignore
      }
      this.speechRecognition = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    this.captureNode?.disconnect();
    this.captureNode = null;
    this.playbackNode?.disconnect();
    this.playbackNode = null;
    if (this.audioCtx && this.audioCtx.state !== "closed") {
      void this.audioCtx.close().catch(() => {});
    }
    this.audioCtx = null;
  }

  private openWebSocket(options: {
    wsUrl: string;
    dynamicVariables?: Record<string, string>;
    mode?: "live" | "demo" | "auto";
  }): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let sawError = false;
      this.updatePipeline({ ws: "connecting" });
      const ws = new WebSocket(options.wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        settled = true;
        this.reconnectAttempts = 0;
        this.updatePipeline({ ws: "connected", stt: "listening", llm: "ready", tts: "ready" });
        ws.send(
          JSON.stringify({
            type: "conversation_initiation_client_data",
            dynamic_variables: options.dynamicVariables ?? {},
            ...(options.mode ? { mode: options.mode } : {}),
          }),
        );
        this.logEvent("ws_open", `Connected to ${options.wsUrl.split("?")[0]}`);
        this.callbacks.onStatus?.("connected");
        this.callbacks.onMode?.("listening");
        resolve();
      };

      ws.onerror = () => {
        sawError = true;
        this.logEvent("ws_socket_error", `WebSocket transport error on ${options.wsUrl.split("?")[0]}`);
      };

      ws.onclose = (ev) => {
        const closeSummary = `Code ${ev.code}${ev.reason ? ` (${ev.reason})` : ""}`;
        this.logEvent("ws_close", closeSummary);
        if (!settled) {
          settled = true;
          this.updatePipeline({ ws: "error" });
          const hint =
            ev.code === 1006
              ? " Ensure the custom server (server.ts via 'npm run dev') is running on this host/port and not plain 'next dev'."
              : "";
          reject(
            new Error(
              `WebSocket handshake failed (${closeSummary})${sawError ? "" : ""}.${hint}`,
            ),
          );
          return;
        }
        const canReconnect =
          !this.manualStop &&
          ev.code !== 1000 &&
          ev.code !== 1008 &&
          this.reconnectAttempts < 2 &&
          this.lastOptions !== null;

        if (canReconnect && this.lastOptions) {
          this.reconnectAttempts += 1;
          this.callbacks.onStatus?.("connecting");
          this.updatePipeline({ ws: "connecting" });
          this.logEvent(
            "ws_reconnect",
            `Reconnecting attempt ${this.reconnectAttempts}/2...`,
          );
          const nextOpts = this.lastOptions;
          this.reconnectTimer = setTimeout(() => {
            void this.openWebSocket(nextOpts).catch((err) => {
              this.callbacks.onStatus?.("error");
              this.updatePipeline({ ws: "error" });
              this.callbacks.onError?.(
                err instanceof Error ? err.message : "Reconnect failed",
              );
              this.cleanupMedia();
            });
          }, 1200);
          return;
        }

        if (!this.manualStop) {
          this.cleanupMedia();
          const finalStatus = ev.code === 1008 || sawError ? "error" : "disconnected";
          this.callbacks.onStatus?.(finalStatus);
          this.updatePipeline({
            ws: finalStatus === "error" ? "error" : "disconnected",
            stt: "idle",
            llm: "idle",
            tts: "idle",
          });
          if (ev.code === 1008 && ev.reason) {
            this.callbacks.onError?.(`WebSocket rejected (1008): ${ev.reason}`);
          } else if (ev.code === 1006) {
            this.callbacks.onError?.("WebSocket disconnected unexpectedly (code 1006).");
          }
        }
      };

      ws.onmessage = (ev) => {
        void this.handleMessage(String(ev.data));
      };
    });
  }

  public async start(options: {
    wsUrl: string;
    dynamicVariables?: Record<string, string>;
    enableMic?: boolean;
    micDeviceId?: string;
    speakerDeviceId?: string;
    mode?: "live" | "demo" | "auto";
    language?: string;
    enableBrowserDemoDictation?: boolean;
  }): Promise<void> {
    this.manualStop = false;
    this.reconnectAttempts = 0;
    this.audioChunksReceived = 0;
    this.audioBytesReceived = 0;
    this.lastOptions = options;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.callbacks.onStatus?.("connecting");
    this.updatePipeline({ ws: "connecting", stt: "idle", llm: "idle", tts: "idle" });

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.audioCtx = new AudioCtx();
      if (options.speakerDeviceId && "setSinkId" in this.audioCtx) {
        try {
          await (
            this.audioCtx as unknown as { setSinkId: (id: string) => Promise<void> }
          ).setSinkId(options.speakerDeviceId);
        } catch {
          // Ignore unsupported sink selection
        }
      }
      await this.audioCtx.resume();
      this.emitTelemetry();

      await this.audioCtx.audioWorklet.addModule(
        "/worklets/pcm-playback-processor.js",
      );
      this.playbackNode = new AudioWorkletNode(
        this.audioCtx,
        "pcm-playback-processor",
      );
      this.gainNode = this.audioCtx.createGain();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.freqBuf = new Uint8Array(
        this.analyser.frequencyBinCount,
      ) as Uint8Array<ArrayBuffer>;

      this.playbackNode.connect(this.gainNode);
      this.gainNode.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);

      this.playbackNode.port.onmessage = ({ data }) => {
        if (data?.type === "playback_state") {
          this.callbacks.onMode?.(data.playing ? "talking" : "listening");
          this.updatePipeline({ tts: data.playing ? "streaming" : "ready" });
          if (!data.playing) this.outputVol = 0;
        }
      };

      if (options.enableMic !== false && navigator.mediaDevices?.getUserMedia) {
        try {
          this.micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              ...(options.micDeviceId ? { deviceId: { exact: options.micDeviceId } } : {}),
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
            },
          });
          const micTrack = this.micStream.getAudioTracks()[0];
          this.emitTelemetry({ micLabel: micTrack?.label || "Default Microphone" });
          await this.audioCtx.audioWorklet.addModule(
            "/worklets/pcm-capture-processor.js",
          );
          const source = this.audioCtx.createMediaStreamSource(this.micStream);
          this.captureNode = new AudioWorkletNode(
            this.audioCtx,
            "pcm-capture-processor",
          );
          this.captureNode.port.onmessage = ({ data }) => {
            if (data?.pcm16 && this.ws?.readyState === WebSocket.OPEN) {
              this.inputVol = Math.min(1, (data.rms ?? 0) * 6);
              this.ws.send(
                JSON.stringify({
                  user_audio_chunk: arrayBufferToBase64(data.pcm16),
                }),
              );
            }
          };
          source.connect(this.captureNode);

          // Optional explicit Demo-Mode browser dictation helper when enabled
          if (options.enableBrowserDemoDictation && options.mode === "demo") {
            const win = window as unknown as {
              SpeechRecognition?: new () => {
                continuous: boolean;
                interimResults: boolean;
                lang: string;
                onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
                start: () => void;
                stop: () => void;
              };
              webkitSpeechRecognition?: new () => {
                continuous: boolean;
                interimResults: boolean;
                lang: string;
                onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
                start: () => void;
                stop: () => void;
              };
            };
            const SpeechRec =
              win.SpeechRecognition || win.webkitSpeechRecognition;
            if (SpeechRec) {
              const rec = new SpeechRec();
              rec.continuous = true;
              rec.interimResults = true;
              rec.lang = options.language || "en-IN";
              rec.onresult = (ev) => {
                const last = ev.results[ev.results.length - 1];
                const text = last?.[0]?.transcript?.trim();
                if (!text) return;
                if (last.isFinal) {
                  this.sendTextMessage(text);
                } else {
                  this.callbacks.onTentativeTranscript?.(text);
                }
              };
              try {
                rec.start();
                this.speechRecognition = rec;
                this.logEvent("browser_demo_stt", "Browser SpeechRecognition helper active for Demo Mode");
              } catch {
                // Ignore if browser rejects SpeechRecognition
              }
            }
          }
        } catch (micErr) {
          this.logEvent(
            "mic_unavailable",
            micErr instanceof Error ? micErr.message : "Microphone denied; text chat active",
          );
        }
      }

      this.volTimer = setInterval(() => {
        if (this.analyser && this.freqBuf) {
          this.analyser.getByteFrequencyData(this.freqBuf);
          let sum = 0;
          for (let i = 0; i < this.freqBuf.length; i++) sum += this.freqBuf[i];
          this.outputVol = Math.min(1, sum / (this.freqBuf.length * 140));
        }
        this.callbacks.onVolume?.(this.muted ? 0 : this.inputVol, this.outputVol);
      }, 60);

      await this.openWebSocket(options);
    } catch (err) {
      this.callbacks.onStatus?.("error");
      this.callbacks.onError?.(
        err instanceof Error ? err.message : "Failed to start voice session",
      );
      await this.stop();
    }
  }

  private async handleMessage(raw: string) {
    try {
      const msg = JSON.parse(raw) as Record<string, unknown>;
      const type = String(msg.type || "");

      switch (type) {
        case "conversation_initiation_metadata": {
          const ev = msg.conversation_initiation_metadata_event as Record<string, unknown>;
          this.logEvent("metadata", `Session ${ev?.conversation_id} (${ev?.residency})`);
          break;
        }
        case "user_transcript": {
          const ev = msg.user_transcription_event as { user_transcript: string };
          this.callbacks.onTranscript?.({
            id: `u-${Date.now()}-${Math.random()}`,
            role: "user",
            text: ev.user_transcript,
            ts: new Date().toLocaleTimeString(),
          });
          this.callbacks.onMode?.("thinking");
          this.updatePipeline({ stt: "ready", llm: "generating" });
          break;
        }
        case "tentative_user_transcript": {
          const ev = msg.tentative_user_transcription_event as { user_transcript: string };
          this.callbacks.onTentativeTranscript?.(ev.user_transcript);
          this.callbacks.onMode?.("processing");
          this.updatePipeline({ stt: "transcribing" });
          this.logEvent("tentative_stt", ev.user_transcript);
          break;
        }
        case "agent_chat_response_part": {
          const ev = msg.text_response_part as { type?: string };
          if (ev?.type === "start") {
            this.updatePipeline({ llm: "generating" });
          } else if (ev?.type === "stop") {
            this.updatePipeline({ llm: "ready" });
          }
          break;
        }
        case "latency_metrics": {
          const ev = msg.latency_metrics_event as {
            ttfa_ms?: number;
            turn_latency_ms?: number;
            tts_first_audio_ms?: number;
            llm_first_token_ms?: number;
            llm_total_ms?: number;
            tool_latency_ms?: number;
            stt_latency_ms?: number;
            tts_provider?: string;
            llm_provider?: string;
            stt_provider?: string;
            is_demo?: boolean;
          };
          this.callbacks.onLatency?.({
            ttfaMs: ev.ttfa_ms,
            turnLatencyMs: ev.turn_latency_ms,
            ttsFirstAudioMs: ev.tts_first_audio_ms,
            llmFirstTokenMs: ev.llm_first_token_ms,
            llmTotalMs: ev.llm_total_ms,
            toolLatencyMs: ev.tool_latency_ms,
            sttLatencyMs: ev.stt_latency_ms,
            ttsProvider: ev.tts_provider,
            llmProvider: ev.llm_provider,
            sttProvider: ev.stt_provider,
            isDemo: ev.is_demo,
          });
          break;
        }
        case "error": {
          const ev = (msg.error ?? {}) as {
            message?: string;
            code?: string;
            missingEnvVars?: string[];
          };
          const detail = ev.missingEnvVars?.length
            ? `${ev.message || "Provider error"} (Missing: ${ev.missingEnvVars.join(", ")})`
            : ev.message || "WebSocket session error";
          this.logEvent("error", detail);
          this.callbacks.onStatus?.("error");
          this.callbacks.onError?.(detail);
          break;
        }
        case "agent_response": {
          const ev = msg.agent_response_event as {
            agent_response: string;
            latency_ms?: number;
          };
          if (typeof ev.latency_ms === "number") {
            this.callbacks.onLatency?.({ turnLatencyMs: ev.latency_ms });
          }
          this.callbacks.onTranscript?.({
            id: `a-${Date.now()}-${Math.random()}`,
            role: "agent",
            text: ev.agent_response,
            ts: new Date().toLocaleTimeString(),
          });
          break;
        }
        case "audio": {
          const ev = msg.audio_event as {
            audio_base_64: string;
            event_id: number;
          };
          if (ev.event_id <= this.lastInterruptId) return;
          if (this.audioCtx) {
            if (this.audioCtx.state === "suspended") {
              void this.audioCtx.resume().catch(() => {});
            }
            if (this.gainNode) {
              const now = this.audioCtx.currentTime;
              this.gainNode.gain.cancelScheduledValues(now);
              this.gainNode.gain.setValueAtTime(1, now);
            }
          }
          const buf = base64ToArrayBuffer(ev.audio_base_64);
          this.audioChunksReceived += 1;
          this.audioBytesReceived += buf.byteLength;
          this.updatePipeline({ tts: "streaming" });
          this.emitTelemetry();
          this.playbackNode?.port.postMessage({ type: "enqueue", buffer: buf }, [buf]);
          break;
        }
        case "interruption": {
          const ev = msg.interruption_event as { event_id: number; reason?: string };
          this.lastInterruptId = ev.event_id;
          this.interruptPlayback();
          this.callbacks.onMode?.("interrupted");
          this.updatePipeline({ tts: "ready", llm: "ready", stt: "listening" });
          setTimeout(() => {
            if (this.ws?.readyState === WebSocket.OPEN) {
              this.callbacks.onMode?.("listening");
            }
          }, 500);
          this.logEvent("interruption", ev.reason || "Barge-in interruption");
          break;
        }
        case "client_tool_call": {
          const tc = msg.client_tool_call as {
            tool_name: string;
            tool_call_id: string;
            parameters: Record<string, unknown>;
          };
          this.logEvent("client_tool_call", `${tc.tool_name}(${JSON.stringify(tc.parameters)})`);
          const handler = this.callbacks.clientTools?.[tc.tool_name];
          let resultStr = "";
          let isError = false;
          if (handler) {
            try {
              const out = await handler(tc.parameters);
              resultStr = typeof out === "string" ? out : JSON.stringify(out);
            } catch (e) {
              resultStr = e instanceof Error ? e.message : "Client tool failed";
              isError = true;
            }
          } else {
            resultStr = JSON.stringify({
              error: `Client tool "${tc.tool_name}" has no client handler registered in this browser session.`,
            });
            isError = true;
          }
          this.ws?.send(
            JSON.stringify({
              type: "client_tool_result",
              tool_call_id: tc.tool_call_id,
              result: resultStr,
              is_error: isError,
            }),
          );
          this.callbacks.onTranscript?.({
            id: `t-${Date.now()}`,
            role: "tool",
            text: `${tc.tool_name} → ${resultStr}`,
            ts: new Date().toLocaleTimeString(),
          });
          break;
        }
        case "agent_tool_response": {
          const ev = msg.agent_tool_response as { tool_name: string; result: string };
          this.logEvent("tool_response", `${ev.tool_name}: ${ev.result}`);
          break;
        }
        case "guardrail_triggered": {
          const ev = msg.guardrail_event as { ruleName?: string; reason?: string };
          this.callbacks.onGuardrail?.(ev);
          this.logEvent("guardrail", `${ev.ruleName}: ${ev.reason}`);
          break;
        }
        case "ping": {
          const ev = msg.ping_event as { event_id: number };
          this.ws?.send(JSON.stringify({ type: "pong", event_id: ev.event_id }));
          break;
        }
      }
    } catch {
      // Ignore malformed frame
    }
  }

  public interruptPlayback(): void {
    this.playbackNode?.port.postMessage({ type: "interrupt" });
    if (this.audioCtx && this.gainNode) {
      const now = this.audioCtx.currentTime;
      const currentGain = Math.max(0.001, this.gainNode.gain.value || 1);
      this.gainNode.gain.cancelScheduledValues(now);
      this.gainNode.gain.setValueAtTime(currentGain, now);
      this.gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    }
    this.callbacks.onMode?.("listening");
  }

  public sendTextMessage(text: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.interruptPlayback();
    this.ws.send(JSON.stringify({ type: "user_message", text }));
  }

  public sendInterrupt(): void {
    this.interruptPlayback();
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "interrupt" }));
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.captureNode?.port.postMessage({ type: "setMuted", isMuted: muted });
  }

  public async stop(): Promise<void> {
    this.manualStop = true;
    this.lastOptions = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.callbacks.onStatus?.("disconnecting");
    if (this.ws) {
      this.ws.close(1000, "User ended session");
      this.ws = null;
    }
    this.cleanupMedia();
    this.inputVol = 0;
    this.outputVol = 0;
    this.callbacks.onVolume?.(0, 0);
    this.updatePipeline({ ws: "disconnected", stt: "idle", llm: "idle", tts: "idle" });
    this.callbacks.onStatus?.("disconnected");
  }
}

export async function runMicrophoneHardwareTest(
  deviceId?: string,
  durationMs = 3500,
  onLevel?: (rms: number, sampleRate: number) => void,
): Promise<{ peakRms: number; sampleRate: number; trackLabel: string }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      echoCancellation: true,
      noiseSuppression: true,
      channelCount: 1,
    },
  });
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  src.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  let peakRms = 0;
  const trackLabel = stream.getAudioTracks()[0]?.label || "Default Microphone";

  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sq = 0;
      for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i];
      const rms = Math.min(1, Math.sqrt(sq / buf.length) * 6);
      if (rms > peakRms) peakRms = rms;
      onLevel?.(rms, ctx.sampleRate);
    }, 60);
    setTimeout(() => {
      clearInterval(timer);
      resolve();
    }, durationMs);
  });

  stream.getTracks().forEach((t) => t.stop());
  await ctx.close().catch(() => {});
  onLevel?.(0, ctx.sampleRate);
  return { peakRms, sampleRate: ctx.sampleRate, trackLabel };
}

export async function runSpeakerHardwareTest(
  deviceId?: string,
  onLevel?: (level: number) => void,
): Promise<{ sampleRate: number; played: boolean }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const ctx = new AudioCtx();
  if (deviceId && "setSinkId" in ctx) {
    try {
      await (
        ctx as unknown as { setSinkId: (id: string) => Promise<void> }
      ).setSinkId(deviceId);
    } catch {
      // Ignore if sink unsupported
    }
  }
  await ctx.resume();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  const freqBuf = new Uint8Array(analyser.frequencyBinCount);
  analyser.connect(ctx.destination);

  const notes = [440, 554.37, 659.25];
  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const t0 = ctx.currentTime + idx * 0.22;
    g.gain.setValueAtTime(0.001, t0);
    g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2);
    osc.connect(g);
    g.connect(analyser);
    osc.start(t0);
    osc.stop(t0 + 0.21);
  });

  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      analyser.getByteFrequencyData(freqBuf);
      let sum = 0;
      for (let i = 0; i < freqBuf.length; i++) sum += freqBuf[i];
      onLevel?.(Math.min(1, sum / (freqBuf.length * 90)));
    }, 50);
    setTimeout(() => {
      clearInterval(timer);
      resolve();
    }, 760);
  });

  const sampleRate = ctx.sampleRate;
  await ctx.close().catch(() => {});
  onLevel?.(0);
  return { sampleRate, played: true };
}
