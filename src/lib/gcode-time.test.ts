import { describe, expect, test } from "bun:test";
import { gcodeSeconds, resolveSliceSeconds } from "./gcode-time";

describe("gcodeSeconds", () => {
  test("integrates distance over feedrate", () => {
    // 60 mm at 3600 mm/min (60 mm/s) = 1 s, then 30 mm at half feed = 1 s.
    const gcode = ["G1 X60 Y0 F3600", "G1 X60 Y30 F1800"].join("\n");
    expect(gcodeSeconds(gcode)).toBeCloseTo(2, 6);
  });

  test("extrusion-only moves use the E distance, absolute and relative", () => {
    const absolute = ["M82", "G1 E5 F300", "G1 E4.2 F300"].join("\n"); // 5 mm + 0.8 mm at 5 mm/s
    expect(gcodeSeconds(absolute)).toBeCloseTo(5.8 / 5, 6);
    const relative = ["M83", "G1 E5 F300", "G92 E0", "G1 E-0.8 F300"].join("\n");
    expect(gcodeSeconds(relative)).toBeCloseTo(5.8 / 5, 6);
  });

  test("dwells count, comments and tool changes do not break parsing", () => {
    const gcode = ["; header", "T3", "G4 S2", "G4 P500", "G1 X10 F600 ; move"].join("\n");
    expect(gcodeSeconds(gcode)).toBeCloseTo(2.5 + 1, 6);
  });

  test("empty or move-free G-code is zero", () => {
    expect(gcodeSeconds("")).toBe(0);
    expect(gcodeSeconds("; only a comment\nM104 S220")).toBe(0);
  });
});

describe("resolveSliceSeconds", () => {
  test("kernel estimate wins when present", () => {
    expect(resolveSliceSeconds(1234, "G1 X60 F3600")).toBe(1234);
  });

  test("missing kernel time falls back to calibrated G-code time", () => {
    // The multi-material kernel path reports filament but no time_estimate;
    // this is the ball-buddies failure (geometry estimate instead of slice).
    const seconds = resolveSliceSeconds(undefined, "G1 X600 F3600");
    expect(seconds).toBeCloseTo(10 * 1.05, 6);
  });

  test("no time anywhere is null", () => {
    expect(resolveSliceSeconds(undefined, null)).toBeNull();
    expect(resolveSliceSeconds(0, "")).toBeNull();
    expect(resolveSliceSeconds(Number.NaN, "; nothing")).toBeNull();
  });
});

/**
 * The root-cause lock: a 10-colour painted slice through the real WASM
 * kernel (the ball-buddies shape — more colours than the U1's four
 * toolheads) must report per-tool filament summing to the total, and the
 * quote time must resolve even though the kernel sends no time_estimate.
 */
describe("10-colour painted slice (WASM)", () => {
  test("per-tool filament sums to total and time resolves from G-code", async () => {
    const { createSlicerClient } = await import("three-slicer/client");
    const settingsApi = await import("three-slicer/settings");

    // Ten small boxes in a row, one paint slot each.
    const boxes = Array.from({ length: 10 }, (_, i) => ({ x: 20 + i * 12, y: 20, w: 10, d: 20, h: 6 }));
    const tris: number[][][] = [];
    for (const b of boxes) {
      const v = [
        [b.x, b.y, 0], [b.x + b.w, b.y, 0], [b.x + b.w, b.y + b.d, 0], [b.x, b.y + b.d, 0],
        [b.x, b.y, b.h], [b.x + b.w, b.y, b.h], [b.x + b.w, b.y + b.d, b.h], [b.x, b.y + b.d, b.h],
      ];
      const faces = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[0,4,7],[0,7,3],[1,2,6],[1,6,5]];
      for (const f of faces) tris.push(f.map((i) => v[i]));
    }
    const stl = new ArrayBuffer(84 + tris.length * 50);
    const view = new DataView(stl);
    view.setUint32(80, tris.length, true);
    tris.forEach((tri, i) => {
      tri.forEach((p, j) => {
        view.setFloat32(84 + i * 50 + 12 + j * 12, p[0], true);
        view.setFloat32(84 + i * 50 + 16 + j * 12, p[1], true);
        view.setFloat32(84 + i * 50 + 20 + j * 12, p[2], true);
      });
    });

    const printer = "Snapmaker U1 (0.4 nozzle)";
    const [processes, filaments] = await Promise.all([
      settingsApi.processPresets(),
      settingsApi.filamentPresets(),
    ]);
    let settings = settingsApi.applyPreset(
      {}, settingsApi.printerSettings(printer), settingsApi.printerKeys,
    );
    settings = settingsApi.applyPreset(
      settings, processes.settingsFor("0.20 Standard @Snapmaker U1 (0.4 nozzle)"), processes.keys,
    );
    settings = settingsApi.applyPreset(
      settings, filaments.settingsFor("Snapmaker PLA @U1"), filaments.keys,
    );
    const params = settingsApi.deriveKernelParams(settings) as Record<string, unknown>;
    params.extruder_count = 10;

    const paintCode = (slot: number) =>
      slot === 0 ? "4" : slot === 1 ? "8" : `${(slot - 2).toString(16).toUpperCase()}C`;
    const facets = new Int32Array(tris.length);
    const codes: string[] = [];
    for (let i = 0; i < tris.length; i++) {
      facets[i] = i;
      codes.push(paintCode(Math.floor(i / 12)));
    }

    const client = createSlicerClient();
    try {
      await client.prepare(stl.slice(0));
      const applied = await client.importPaint(facets, codes.join("\n"));
      expect(applied.applied).toBe(tris.length);
      const result = await client.slice(stl, params, { onLayer: () => {} });
      expect(result.error ?? null).toBeNull();
      const stats = result.stats as Record<string, unknown>;
      const byTool = stats.filament_mm_by_tool as number[];
      expect(byTool).toHaveLength(10);
      expect(byTool.every((mm) => mm > 0)).toBe(true);
      const sum = byTool.reduce((a, b) => a + b, 0);
      expect(Math.abs(sum - Number(stats.filament_mm))).toBeLessThan(1);
      expect(Number(stats.filament_mm_purge)).toBeGreaterThan(0);
      // The kernel sends no time for painted slices; the G-code must carry it.
      const seconds = resolveSliceSeconds(stats.time_estimate, result.gcode ?? null);
      expect(seconds).not.toBeNull();
      expect(seconds!).toBeGreaterThan(60);
    } finally {
      client.terminate();
    }
  }, 60_000);
});
