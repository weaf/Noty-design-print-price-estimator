import { describe, expect, test } from "bun:test";
import { buildQuote, scaleMetrics } from "./estimate";
import { sampleModels } from "./mesh";
import { defaultSettings, normaliseSettings } from "./pricing.config";

const sample = (id: string) => {
  const found = sampleModels().find((s) => s.id === id);
  if (!found) throw new Error(`no sample ${id}`);
  return found.mesh;
};

describe("price formula", () => {
  test("material + machine time", () => {
    const quote = buildQuote({
      metrics: sample("cube").metrics,
      materialId: "pla",
      sliced: { grams: 1000, metres: 335, seconds: 3600, slicer: "Test" },
    });
    expect(quote.method).toBe("slicer");
    expect(quote.breakdown.materialSEK).toBe(100); // 1 kg PLA at 100 kr/kg
    expect(quote.breakdown.machineSEK).toBe(15); // 1 h at 15 kr/h
    expect(quote.breakdown.totalSEK).toBe(115);
  });

  test("small quotes have no minimum charge (owner decision 2026-12-27)", () => {
    // Real slice of the cylinder sample: 17,8 g, 1 h 7 min.
    const quote = buildQuote({
      metrics: sample("cylinder").metrics,
      materialId: "pla",
      sliced: { grams: 17.8, metres: 6.0, seconds: 4020, slicer: "Test" },
    });
    const { materialSEK, machineSEK, totalSEK } = quote.breakdown;
    expect(materialSEK).toBe(1.78); // 17,8 g PLA at 100 kr/kg
    expect(machineSEK).toBe(16.75); // 1 h 7 min at 15 kr/h
    expect(totalSEK).toBe(18.53);
    expect(totalSEK).toBeLessThan(50);
  });

  test("estimate label carries the reason there is no slice", () => {
    const quote = buildQuote({
      metrics: sample("cube").metrics,
      materialId: "pla",
      estimateReason: "the slicer timed out",
    });
    expect(quote.method).toBe("estimate");
    expect(quote.methodLabel).toBe("Geometry estimate — the slicer timed out");
  });
});

describe("fallback calibration", () => {
  // Real OrcaSlicer slices at the shipped settings (live test 2026-12-27):
  // cylinder 17,9 g / 1 h 7 min, torus 15,7 g / 1 h 19 min,
  // torus 200 % PETG 90,4 g / 7 h 32 min. The geometry estimate's grams run
  // higher (support approximation), so its time should land in the same
  // neighbourhood as the sliced time — not a third of it, as flow 9 gave.
  test("effective flow is the calibrated value", () => {
    expect(defaultSettings.machine.effectiveFlowMm3s).toBe(3.2);
  });

  test("torus at 200 % estimate time is near the sliced 7 h 32 min", () => {
    const quote = buildQuote({ metrics: sample("torus").metrics, materialId: "petg", scalePercent: 200 });
    const hours = quote.printSeconds / 3600;
    expect(hours).toBeGreaterThan(6.5);
    expect(hours).toBeLessThan(9);
    expect(quote.breakdown.totalSEK).toBeGreaterThan(110);
  });

  test("torus at 300 % is no longer drastically underpriced", () => {
    const quote = buildQuote({ metrics: sample("torus").metrics, materialId: "petg", scalePercent: 300 });
    expect(quote.printSeconds / 3600).toBeGreaterThan(20);
    expect(quote.breakdown.totalSEK).toBeGreaterThan(300);
  });
});

describe("shipped defaults match live prices.json", () => {
  test("material prices and densities", () => {
    const byId = Object.fromEntries(defaultSettings.materials.map((m) => [m.id, m]));
    expect(byId.pla?.pricePerKg).toBe(100);
    expect(byId.petg?.pricePerKg).toBe(100);
    expect(byId.petg?.densityGcm3).toBe(1.24);
    expect(byId.tpu?.pricePerKg).toBe(450);
    expect(defaultSettings.machine.hourlyRate).toBe(15);
  });

  test("normaliseSettings falls back to defaults on junk", () => {
    const settings = normaliseSettings({ materials: "nope", machine: { hourlyRate: "x" } });
    expect(settings.materials.map((m) => m.pricePerKg)).toEqual([100, 100, 450]);
    expect(settings.machine.hourlyRate).toBe(15);
    expect(settings.machine.effectiveFlowMm3s).toBe(3.2);
  });
});

describe("sample model metrics", () => {
  test("torus volume is the faceted ~31,3 cm³, cylinder ~42,3 cm³", () => {
    expect(sample("torus").metrics.volumeMm3 / 1000).toBeCloseTo(31.3, 0);
    expect(sample("cylinder").metrics.volumeMm3 / 1000).toBeCloseTo(42.3, 0);
    expect(sample("cube").metrics.volumeMm3 / 1000).toBeCloseTo(8, 5);
  });

  test("scaleMetrics scales volume with s³ and dims with s", () => {
    const scaled = scaleMetrics(sample("torus").metrics, 2);
    expect(scaled.volumeMm3).toBeCloseTo(sample("torus").metrics.volumeMm3 * 8, 3);
    expect(scaled.widthMm).toBeCloseTo(132, 5);
  });
});
