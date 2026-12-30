/**
 * What the quote card shows while a slice runs. The kernel reports real
 * progress (layers done of total, for painted and unpainted slices alike —
 * measured 2026-12-28), so the bar is determinate whenever the slicer has
 * reported a fraction and honestly indeterminate before that; no invented
 * percentages. The phases around the kernel call are the app's own steps.
 */
import type { MessageKey } from "./i18n";

export type SlicePhase = "preparing" | "slicing" | "pricing";

/** One progress report from the slicer; fraction is 0–1, null when unknown. */
export type SliceProgressUpdate = { phase: SlicePhase; fraction: number | null };

/** Progress plus when the slice started, for the elapsed-seconds readout. */
export type SliceProgressState = SliceProgressUpdate & { startedAt: number };

/** After this long, reassure the visitor that a slow slice is normal. */
export const SLOW_HINT_AFTER_MS = 8_000;

export function phaseMessageKey(phase: SlicePhase): MessageKey {
  switch (phase) {
    case "preparing":
      return "progress.preparing";
    case "slicing":
      return "progress.slicing";
    case "pricing":
      return "progress.pricing";
  }
}

/** Whole percent for the bar and readout; null while the fraction is unknown. */
export function progressPercent(fraction: number | null): number | null {
  if (fraction === null || !Number.isFinite(fraction)) return null;
  return Math.min(100, Math.max(0, Math.round(fraction * 100)));
}

export function elapsedSeconds(startedAt: number, now: number): number {
  return Math.max(0, Math.floor((now - startedAt) / 1000));
}

export function showSlowHint(startedAt: number, now: number): boolean {
  return now - startedAt >= SLOW_HINT_AFTER_MS;
}
