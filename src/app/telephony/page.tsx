"use client";

import React, { useEffect, useState } from "react";
import { Loader2, PhoneCall, PhoneForwarded, Plus, Trash2 } from "lucide-react";

interface PhoneNum {
  id: string;
  phoneNumber: string;
  label: string;
  provider: string;
  residency: string;
  sipConfigJson: string;
  assignedAgent?: { id: string; name: string } | null;
}

interface CallItem {
  id: string;
  direction: string;
  fromNumber: string;
  toNumber: string;
  provider: string;
  status: string;
  transferTarget: string | null;
  durationSecs: number;
  metadataJson: string;
  createdAt: string;
  agent?: { name: string } | null;
}

interface AgentOption {
  id: string;
  name: string;
}

export default function TelephonyPage() {
  const [numbers, setNumbers] = useState<PhoneNum[]>([]);
  const [calls, setCalls] = useState<CallItem[]>([]);
  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [callPreview, setCallPreview] = useState<string | null>(null);

  // Add Number
  const [phoneNumber, setPhoneNumber] = useState("+918045687788");
  const [label, setLabel] = useState("Exotel Support Line");
  const [provider, setProvider] = useState("exotel");
  const [residency, setResidency] = useState("in-residency");
  const [assignedAgentId, setAssignedAgentId] = useState("");
  const [adding, setAdding] = useState(false);

  // Outbound Call
  const [outboundFromId, setOutboundFromId] = useState("");
  const [outboundAgentId, setOutboundAgentId] = useState("");
  const [toNumber, setToNumber] = useState("+919820012345");
  const [callerPrompt, setCallerPrompt] = useState(
    "Hi, please check my order ORD-9921 or transfer me to a human.",
  );
  const [dialing, setDialing] = useState(false);

  const load = async () => {
    const [tRes, aRes] = await Promise.all([
      fetch("/api/telephony/numbers").then((r) => r.json()),
      fetch("/api/agents").then((r) => r.json()),
    ]);
    setNumbers(tRes.numbers ?? []);
    setCalls(tRes.calls ?? []);
    setAgents(aRes.agents ?? []);
    if (tRes.numbers?.length && !outboundFromId) setOutboundFromId(tRes.numbers[0].id);
    if (aRes.agents?.length && !assignedAgentId) {
      setAssignedAgentId(aRes.agents[0].id);
      setOutboundAgentId(aRes.agents[0].id);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    setError(null);
    const res = await fetch("/api/telephony/numbers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phoneNumber,
        label,
        provider,
        residency,
        assignedAgentId: assignedAgentId || null,
      }),
    });
    const data = await res.json();
    setAdding(false);
    if (!res.ok) return setError(data.error || "Failed to add number");
    await load();
  };

  const triggerOutbound = async (e: React.FormEvent) => {
    e.preventDefault();
    setDialing(true);
    setError(null);
    setCallPreview(null);
    const res = await fetch("/api/telephony/outbound", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phoneNumberId: outboundFromId,
        agentId: outboundAgentId,
        toNumber,
        simulatedCallerPrompt: callerPrompt,
      }),
    });
    const data = await res.json();
    setDialing(false);
    if (!res.ok) return setError(data.error || "Outbound call failed");
    setCallPreview(
      `[${data.isDemo ? "DEMO CALL" : "LIVE CARRIER"}] Greeting: "${data.previewTurn.greeting}" → Caller: "${data.previewTurn.caller}" → Agent: "${data.previewTurn.agentReply}"`,
    );
    await load();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Telephony &amp; India SIP Integrations
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Manage Exotel, Ozonetel, Plivo, Twilio, and SIP trunk lines with India (+91) Domestic Anchored residency validation and outbound call dispatch.
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-300">
          {error}
        </div>
      )}
      {callPreview && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          {callPreview}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Provision Line */}
        <form
          onSubmit={addNumber}
          className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3"
        >
          <div className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-cyan-400" />
            <h2 className="text-base font-semibold text-white">
              Connect Phone Number / SIP Trunk
            </h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              required
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="+918045681234"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <input
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Line label"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            >
              <option value="exotel">Exotel (India Voicebot WS)</option>
              <option value="ozonetel">Ozonetel (India CCaaS SIP)</option>
              <option value="plivo">Plivo (Zentrunk SIP)</option>
              <option value="twilio">Twilio (Media Streams)</option>
              <option value="sip_trunk">Generic SIP Trunk</option>
            </select>
            <select
              value={residency}
              onChange={(e) => setResidency(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            >
              <option value="in-residency">in-residency (India TRAI)</option>
              <option value="global">global</option>
              <option value="us">us</option>
              <option value="eu-residency">eu-residency</option>
            </select>
          </div>
          <select
            value={assignedAgentId}
            onChange={(e) => setAssignedAgentId(e.target.value)}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                Assign Agent: {a.name}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={adding}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-zinc-950"
          >
            {adding && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Register Number
          </button>
        </form>

        {/* Outbound Call Dispatch */}
        <form
          onSubmit={triggerOutbound}
          className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3"
        >
          <div className="flex items-center gap-2">
            <PhoneForwarded className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">
              Initiate Outbound Call
            </h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              value={outboundFromId}
              onChange={(e) => setOutboundFromId(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            >
              {numbers.map((n) => (
                <option key={n.id} value={n.id}>
                  From: {n.phoneNumber} ({n.provider})
                </option>
              ))}
            </select>
            <input
              required
              value={toNumber}
              onChange={(e) => setToNumber(e.target.value)}
              placeholder="To E.164 (+91...)"
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
          </div>
          <select
            value={outboundAgentId}
            onChange={(e) => setOutboundAgentId(e.target.value)}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
          >
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                Agent: {a.name}
              </option>
            ))}
          </select>
          <input
            value={callerPrompt}
            onChange={(e) => setCallerPrompt(e.target.value)}
            placeholder="Simulated caller utterance (for Demo Mode preview)"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
          />
          <button
            type="submit"
            disabled={dialing || !outboundFromId}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950"
          >
            {dialing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PhoneCall className="h-3.5 w-3.5" />}
            Place Outbound Call
          </button>
        </form>
      </div>

      {/* Provisioned Numbers */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Configured Numbers &amp; Trunks</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {numbers.map((n) => (
            <div
              key={n.id}
              className="rounded-lg border border-zinc-800 bg-zinc-950 p-3.5 text-xs space-y-1.5"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-white">
                  {n.phoneNumber}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/telephony/numbers/${n.id}`, { method: "DELETE" });
                    await load();
                  }}
                  className="text-zinc-500 hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="text-zinc-400">{n.label}</div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <span className="rounded bg-zinc-800 px-1.5 py-0.5 uppercase text-cyan-300">
                  {n.provider}
                </span>
                <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-300">
                  {n.residency}
                </span>
              </div>
              <div className="text-[11px] text-zinc-500">
                Agent: {n.assignedAgent?.name ?? "Unassigned"}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Call Logs */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Recent Call Logs</h2>
        {calls.length === 0 ? (
          <p className="text-xs text-zinc-500">No calls placed yet.</p>
        ) : (
          <div className="divide-y divide-zinc-800 text-xs">
            {calls.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-mono text-white">
                    {c.fromNumber} → {c.toNumber}
                  </span>
                  <span className="ml-2 text-zinc-400">
                    ({c.provider} · {c.agent?.name ?? "Agent"})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-zinc-800 px-2 py-0.5 capitalize text-zinc-200">
                    {c.status}
                  </span>
                  {c.transferTarget && (
                    <span className="text-amber-300">→ {c.transferTarget}</span>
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
