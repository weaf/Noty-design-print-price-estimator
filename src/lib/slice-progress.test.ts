import { describe, expect, test } from "bun:test";
import {
  elapsedSeconds,
  phaseMessageKey,
  progressPercent,
  showSlowHint,
  SLOW_HINT_AFTER_MS,
} from "./slice-progress";
import { messages } from "./i18n";

describe("slice progress", () => {
  test("every phase has a step text in both languages", () => {
    for (const phase of ["preparing", "slicing", "pricing"] as const) {
      const key = phaseMessageKey(phase);
      expect(messages.sv[key].trim()).not.toBe("");
      expect(messages.en[key].trim()).not.toBe("");
    }
    expect(messages.sv["progress.slowHint"]).toContain("minut");
    expect(messages.en["progress.slowHint"]).toContain("minute");
  });

  test("percent is clamped and only shown for a known fraction", () => {
    expect(progressPercent(null)).toBeNull();
    expect(progressPercent(Number.NaN)).toBeNull();
    expect(progressPercent(0)).toBe(0);
    expect(progressPercent(0.426)).toBe(43);
    expect(progressPercent(1)).toBe(100);
    expect(progressPercent(1.4)).toBe(100);
    expect(progressPercent(-0.2)).toBe(0);
  });

  test("elapsed seconds tick up from the start and never go negative", () => {
    expect(elapsedSeconds(1_000, 1_000)).toBe(0);
    expect(elapsedSeconds(1_000, 1_999)).toBe(0);
    expect(elapsedSeconds(1_000, 13_400)).toBe(12);
    expect(elapsedSeconds(5_000, 1_000)).toBe(0);
  });

  test("the reassuring hint appears only after a few seconds", () => {
    expect(showSlowHint(0, SLOW_HINT_AFTER_MS - 1)).toBe(false);
    expect(showSlowHint(0, SLOW_HINT_AFTER_MS)).toBe(true);
    expect(showSlowHint(10_000, 60_000)).toBe(true);
  });
});
