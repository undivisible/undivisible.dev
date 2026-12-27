"use client";

import { useEffect, useRef } from "react";
import { personalAsciiGrid } from "@/components/ascii-content";
import type { VmProgress } from "@/lib/os/vm";

export function MachineIntro({
  progress,
  exiting,
  onSkip,
}: {
  progress: VmProgress;
  exiting: boolean;
  onSkip: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef({ progress, exiting });
  latest.current = { progress, exiting };

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches) return;
    let frame = 0;
    let erased = 0;
    let previous = performance.now();
    let cells: { x: number; y: number; char: string; order: number }[] = [];
    let fontSize = 12;
    const resize = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      const grid = personalAsciiGrid(width, height);
      fontSize = grid.mobile ? 8 : 14;
      const chars = ".,:;-=+*#%&";
      cells = Array.from({ length: grid.columns * grid.rows }, (_, index) => ({
        x: (index % grid.columns) * grid.cellWidth,
        y: Math.floor(index / grid.columns) * grid.cellHeight,
        char: chars[Math.floor(Math.random() * chars.length)] ?? ".",
        order: Math.random(),
      }));
    };
    const draw = (now: number) => {
      const elapsed = Math.min(now - previous, 100);
      previous = now;
      const state = latest.current;
      const target = state.exiting
        ? 1
        : Math.min(0.9, (state.progress.percent ?? 0) / 100);
      erased = Math.max(
        erased,
        erased + (target - erased) * Math.min(1, elapsed / 90),
      );
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.font = `${fontSize}px monospace`;
      context.fillStyle = getComputedStyle(canvas).color;
      for (const cell of cells) {
        if (cell.order >= erased) context.fillText(cell.char, cell.x, cell.y);
      }
      if (!motion.matches) frame = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    frame = requestAnimationFrame(draw);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className={`machine-intro${exiting ? " is-exit" : ""}`}>
      <canvas ref={canvasRef} aria-hidden="true" />
      <div className="machine-intro-copy">
        <p className="machine-cover-title">Alpenglow</p>
        <noscript>
          <p className="machine-cover-line">
            JavaScript is needed for Linux. The portfolio works without it.
          </p>
          <a href="https://undivisible.dev/">Open the portfolio →</a>
        </noscript>
        <p className="machine-cover-line" role="status">
          {progress.message === "cold"
            ? "Preparing the machine…"
            : progress.message}
        </p>
        {progress.stage !== "failed" ? (
          <p className="machine-cover-fine">
            The boot screen appears when the image is ready.
          </p>
        ) : null}
        {progress.stage !== "failed" ? (
          <button type="button" onClick={onSkip}>
            Show boot screen
          </button>
        ) : (
          <a href="https://undivisible.dev/">Continue to the portfolio →</a>
        )}
      </div>
    </div>
  );
}
