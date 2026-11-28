"use client";

import React, { useEffect, useRef } from "react";
import type { AgentMode } from "@/lib/audio/browserAgentSession";

export function ReactiveOrb({
  mode,
  inputVolume = 0,
  outputVolume = 0,
  active = false,
}: {
  mode: AgentMode;
  inputVolume?: number;
  outputVolume?: number;
  active?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let phase = 0;

    const render = () => {
      phase += mode === "talking" ? 0.08 : mode === "thinking" ? 0.05 : 0.025;
      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;

      ctx.clearRect(0, 0, w, h);

      const energy = active
        ? Math.max(outputVolume, inputVolume, mode === "talking" ? 0.35 : 0.12)
        : 0.06;
      const baseRadius = 56 + energy * 18;

      const grad = ctx.createRadialGradient(
        cx - 12,
        cy - 14,
        10,
        cx,
        cy,
        baseRadius + 24,
      );
      if (mode === "talking") {
        grad.addColorStop(0, "#67e8f9");
        grad.addColorStop(0.55, "#6366f1");
        grad.addColorStop(1, "rgba(99, 102, 241, 0)");
      } else if (mode === "thinking") {
        grad.addColorStop(0, "#fde68a");
        grad.addColorStop(0.55, "#f59e0b");
        grad.addColorStop(1, "rgba(245, 158, 11, 0)");
      } else {
        grad.addColorStop(0, "#a5f3fc");
        grad.addColorStop(0.55, "#0ea5e9");
        grad.addColorStop(1, "rgba(14, 165, 233, 0)");
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      const points = 64;
      for (let i = 0; i <= points; i++) {
        const angle = (i / points) * Math.PI * 2;
        const wobble =
          Math.sin(angle * 3 + phase) * (4 + energy * 12) +
          Math.cos(angle * 5 - phase * 1.4) * (2 + energy * 8);
        const r = baseRadius + wobble;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();

      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [mode, inputVolume, outputVolume, active]);

  return (
    <div className="relative flex flex-col items-center justify-center">
      <canvas ref={canvasRef} width={200} height={200} className="h-44 w-44" />
      <span className="mt-1 rounded-full border border-zinc-800 bg-zinc-900/90 px-3 py-0.5 text-xs font-medium capitalize text-zinc-300">
        {active ? mode : "idle"}
      </span>
    </div>
  );
}
