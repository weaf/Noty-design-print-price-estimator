import { describe, expect, test } from "bun:test";
import { exceedsBuildVolume, sliceFailureText } from "./slicer.browser";

const bed = { xMm: 270, yMm: 270, zMm: 270 };

describe("exceedsBuildVolume", () => {
  test("the ball-buddies print layout (361 × 240 × 47 mm) does not fit", () => {
    // Reported 2026-12-28: slicing this plate burned the whole timeout
    // before falling back to the geometry estimate.
    expect(exceedsBuildVolume({ widthMm: 361.2, depthMm: 240.5, heightMm: 46.7 }, bed)).toBe(true);
  });

  test("the assembled ball buddies (148 × 103 × 141 mm) fit", () => {
    expect(exceedsBuildVolume({ widthMm: 148.3, depthMm: 102.5, heightMm: 140.5 }, bed)).toBe(false);
  });

  test("any single axis over the volume is too large, exactly at it fits", () => {
    expect(exceedsBuildVolume({ widthMm: 270, depthMm: 270, heightMm: 270 }, bed)).toBe(false);
    expect(exceedsBuildVolume({ widthMm: 100, depthMm: 100, heightMm: 271 }, bed)).toBe(true);
    expect(exceedsBuildVolume({ widthMm: 100, depthMm: 300, heightMm: 100 }, bed)).toBe(true);
  });

  test("the failure text names the reason", () => {
    expect(sliceFailureText({ reason: "too-large" })).toContain("does not fit the build volume");
  });
});
