export type MachineStage = "cold" | "loading" | "booting" | "ready" | "failed";

export function cssToGuest(
  xCss: number,
  yCss: number,
  rectW: number,
  rectH: number,
  guestW: number,
  guestH: number,
): { x: number; y: number } {
  if (rectW <= 0 || rectH <= 0 || guestW <= 0 || guestH <= 0)
    return { x: 0, y: 0 };
  const scale = Math.min(rectW / guestW, rectH / guestH);
  const left = (rectW - guestW * scale) / 2;
  const top = (rectH - guestH * scale) / 2;
  return {
    x: Math.max(0, Math.min(guestW, Math.round((xCss - left) / scale))),
    y: Math.max(0, Math.min(guestH, Math.round((yCss - top) / scale))),
  };
}

export function guestDelta(
  from: { x: number; y: number },
  to: { x: number; y: number },
): { dx: number; dy: number } {
  return { dx: to.x - from.x, dy: to.y - from.y };
}

export function coverVisible(opts: {
  skipped: boolean;
  stage: MachineStage;
}): boolean {
  if (opts.stage === "failed") return true;
  if (opts.skipped) return false;
  return opts.stage === "cold" || opts.stage === "loading";
}
