"use client";

import React from "react";

export function LiveWaveform({
  level,
  bars = 24,
  colorClass = "bg-cyan-400",
}: {
  level: number;
  bars?: number;
  colorClass?: string;
}) {
  return (
    <div className="flex h-10 items-center justify-center gap-1">
      {Array.from({ length: bars }).map((_, idx) => {
        const wave = Math.abs(Math.sin((idx + 1) * 0.65 + level * 8));
        const pct = Math.max(12, Math.min(100, Math.round((0.15 + level * wave) * 100)));
        return (
          <div
            key={idx}
            className={`w-1 rounded-full transition-all duration-75 ${colorClass}`}
            style={{ height: `${pct}%`, opacity: level > 0.02 ? 0.9 : 0.35 }}
          />
        );
      })}
    </div>
  );
}
