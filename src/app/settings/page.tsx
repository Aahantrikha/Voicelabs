"use client";

import React, { useEffect, useState } from "react";
import { Copy, KeyRound, Plus, ShieldCheck, Trash2 } from "lucide-react";

interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export default function SettingsPage() {
  const [workspaceName, setWorkspaceName] = useState("");
  const [residency, setResidency] = useState("in-residency");
  const [zeroRetention, setZeroRetention] = useState(false);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const load = async () => {
    const [wRes, kRes] = await Promise.all([
      fetch("/api/workspaces").then((r) => r.json()),
      fetch("/api/api-keys").then((r) => r.json()),
    ]);
    if (wRes.workspace) {
      setWorkspaceName(wRes.workspace.name);
      setResidency(wRes.workspace.residency);
      setZeroRetention(wRes.workspace.zeroRetentionMode);
    }
    setApiKeys(kRes.apiKeys ?? []);
  };

  useEffect(() => {
    void load();
  }, []);

  const saveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/workspaces", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: workspaceName,
        residency,
        zeroRetentionMode: zeroRetention,
      }),
    });
    if (res.ok) setSavedMsg("Workspace residency and privacy settings saved.");
  };

  const createKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatedRawKey(null);
    const res = await fetch("/api/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newKeyName }),
    });
    const data = await res.json();
    if (res.ok) {
      setCreatedRawKey(data.rawKey);
      setNewKeyName("");
      await load();
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          Workspace, Data Residency &amp; API Keys
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Configure regional residency endpoints, Zero Retention privacy controls, and workspace API keys.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={saveWorkspace}
          className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">
              Workspace &amp; Compliance
            </h2>
          </div>

          {savedMsg && (
            <div className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {savedMsg}
            </div>
          )}

          <div>
            <label className="text-xs text-zinc-400">Workspace Name</label>
            <input
              required
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label className="text-xs text-zinc-400">
              Data Residency Cluster
            </label>
            <select
              value={residency}
              onChange={(e) => setResidency(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-white"
            >
              <option value="in-residency">India (in-residency local cluster)</option>
              <option value="global">Global (local default)</option>
              <option value="us">US (us-local)</option>
              <option value="eu-residency">EU (eu-residency local)</option>
              <option value="sg-residency">Singapore (sg-residency local)</option>
            </select>
          </div>

          <label className="flex items-start gap-2.5 rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={zeroRetention}
              onChange={(e) => setZeroRetention(e.target.checked)}
              className="mt-0.5 accent-cyan-400"
            />
            <span>
              <strong>Zero Retention Mode</strong> — Skip persisting voice agent transcripts and conversation rows to the database for strict PII/HIPAA privacy.
            </span>
          </label>

          <button
            type="submit"
            className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-cyan-400"
          >
            Save Workspace Settings
          </button>
        </form>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-cyan-400" />
            <h2 className="text-base font-semibold text-white">API Keys</h2>
          </div>

          <form onSubmit={createKey} className="flex gap-2">
            <input
              required
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="Key name (e.g. CI Pipeline)"
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-zinc-950"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Key
            </button>
          </form>

          {createdRawKey && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-1">
              <div className="font-semibold text-amber-200">
                Copy your API key now (shown once):
              </div>
              <div className="flex items-center justify-between gap-2 font-mono text-white">
                <span className="truncate">{createdRawKey}</span>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(createdRawKey)}
                  className="text-amber-300 hover:text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2 text-xs">
            {apiKeys.length === 0 ? (
              <p className="text-zinc-500">No API keys created yet.</p>
            ) : (
              apiKeys.map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2"
                >
                  <div>
                    <div className="font-medium text-white">{k.name}</div>
                    <div className="font-mono text-[11px] text-zinc-500">
                      {k.keyPrefix}••••••••
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/api-keys/${k.id}`, { method: "DELETE" });
                      await load();
                    }}
                    className="text-zinc-500 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
