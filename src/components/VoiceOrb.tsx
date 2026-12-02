import { useEffect, useRef } from "react";
import type { AcousticAudioEngine } from "../lib/audioEngine";

export type OrbState = "idle" | "listening" | "thinking" | "speaking";

interface VoiceOrbProps {
  state: OrbState;
  audioEngine: AcousticAudioEngine;
  onClick: () => void;
}

export function VoiceOrb({ state, audioEngine, onClick }: VoiceOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<OrbState>(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let t = 0;
    let smoothEnergy = 0;

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = 280;
      if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const currentState = stateRef.current;

      const outputEnergy = audioEngine.getOutputEnergy();
      let targetEnergy = 0.06;
      if (currentState === "speaking") {
        targetEnergy = Math.max(0.24, outputEnergy);
      } else if (currentState === "listening") {
        targetEnergy = 0.18 + Math.sin(t * 2.5) * 0.05;
      } else if (currentState === "thinking") {
        targetEnergy = 0.2;
      }

      smoothEnergy += (targetEnergy - smoothEnergy) * 0.16;
      t += prefersReducedMotion
        ? 0.004
        : currentState === "speaking"
        ? 0.045
        : currentState === "thinking"
        ? 0.036
        : currentState === "listening"
        ? 0.025
        : 0.012;

      const radius = 108 + (currentState === "speaking" ? smoothEnergy * 10 : smoothEnergy * 4);

      // Subtle atmospheric aura outside the sphere when active
      if (currentState !== "idle") {
        const aura = ctx.createRadialGradient(cx, cy, radius * 0.85, cx, cy, radius + 24);
        aura.addColorStop(0, "rgba(59, 130, 246, 0.14)");
        aura.addColorStop(1, "rgba(59, 130, 246, 0)");
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 24, 0, Math.PI * 2);
        ctx.fill();
      }

      // Clip into crisp circular sky-blue sphere (matching ChatGPT Voice cloud orb)
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();

      // Base sky gradient: rich cobalt top -> luminous periwinkle/sky bottom
      const baseGrad = ctx.createLinearGradient(cx, cy - radius, cx, cy + radius);
      baseGrad.addColorStop(0, "#3B6FF5");
      baseGrad.addColorStop(0.45, "#6093FA");
      baseGrad.addColorStop(1, "#BDD6FE");
      ctx.fillStyle = baseGrad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      // Drifting volumetric cloud wisps inside the orb
      const cloudLayers = [
        {
          ox: Math.sin(t * 0.9) * 28,
          oy: 18 + Math.cos(t * 0.7) * (8 + smoothEnergy * 18),
          rx: radius * 0.95,
          ry: radius * 0.56,
          alpha: 0.88,
        },
        {
          ox: -26 + Math.cos(t * 1.1) * 32,
          oy: 28 + Math.sin(t * 1.3) * (10 + smoothEnergy * 22),
          rx: radius * 0.78,
          ry: radius * 0.44,
          alpha: 0.82,
        },
        {
          ox: 30 + Math.sin(t * 1.4) * 24,
          oy: 42 + Math.cos(t * 1.1) * (8 + smoothEnergy * 16),
          rx: radius * 0.82,
          ry: radius * 0.46,
          alpha: 0.92,
        },
        {
          ox: Math.cos(t * 0.8) * 18,
          oy: -10 + Math.sin(t * 1.6) * (6 + smoothEnergy * 26),
          rx: radius * 0.62,
          ry: radius * 0.28,
          alpha: currentState === "speaking" ? 0.52 : 0.34,
        },
      ];

      for (const layer of cloudLayers) {
        const lx = cx + layer.ox;
        const ly = cy + layer.oy;
        const r = Math.max(layer.rx, layer.ry);
        const grad = ctx.createRadialGradient(lx, ly, r * 0.08, lx, ly, r);
        grad.addColorStop(0, `rgba(255, 255, 255, ${layer.alpha})`);
        grad.addColorStop(0.5, `rgba(241, 246, 255, ${layer.alpha * 0.58})`);
        grad.addColorStop(1, "rgba(191, 219, 254, 0)");

        ctx.save();
        ctx.translate(lx, ly);
        ctx.scale(layer.rx / r, layer.ry / r);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Soft bottom atmospheric mist
      const mistGrad = ctx.createLinearGradient(cx, cy + 10, cx, cy + radius);
      mistGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
      mistGrad.addColorStop(0.65, "rgba(219, 234, 254, 0.48)");
      mistGrad.addColorStop(1, "rgba(191, 219, 254, 0.72)");
      ctx.fillStyle = mistGrad;
      ctx.fillRect(cx - radius, cy, radius * 2, radius);

      ctx.restore();
      ctx.restore();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [audioEngine]);

  const ariaLabel =
    state === "speaking"
      ? "Interrupt assistant voice"
      : state === "listening"
      ? "Listening — tap to pause"
      : "Start voice conversation";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="relative flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 transition-transform duration-200 active:scale-[0.97] cursor-pointer"
    >
      <canvas
        ref={canvasRef}
        className="w-[240px] h-[240px] sm:w-[276px] sm:h-[276px] block"
      />
    </button>
  );
}
