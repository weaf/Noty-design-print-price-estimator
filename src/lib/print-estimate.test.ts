import { describe, expect, test } from "bun:test";
import {
  buildPreSlicedQuote,
  printEstimateApplies,
  printEstimateMatchesModel,
  validatePrintEstimate,
} from "./print-estimate";
import { parseHandoffMessage, HANDOFF_ORIGIN } from "./handoff";
import { defaultSettings } from "./pricing.config";
import { methodText } from "./i18n";
import type { MeshMetrics } from "./estimate";

const valid = {
  version: 1,
  source: "pre-sliced",
  modelId: "ball-buddies",
  presetName: "Pac man",
  parameterHash: "abc123",
  dimensionsMm: { x: 148.3, y: 102.5, z: 140.5 },
  printTimeSeconds: 72960,
  filaments: [
    { colorHex: "#ffcc05", grams: 87.4 },
    { colorHex: "#151521", grams: 45.1 },
  ],
  primeTowerGrams: 19.8,
  profile: { printer: "Snapmaker U1", material: "PLA" },
};

const metrics: MeshMetrics = {
  volumeMm3: 155600,
  surfaceAreaMm2: 90000,
  overhangAreaMm2: 0,
  heightMm: 140.5,
  widthMm: 148.3,
  depthMm: 102.5,
  triangles: 1000,
};

describe("validatePrintEstimate", () => {
  test("accepts a well-formed estimate and normalises colour hex", () => {
    const estimate = validatePrintEstimate(valid);
    expect(estimate?.modelId).toBe("ball-buddies");
    expect(estimate?.filaments[0].colorHex).toBe("#FFCC05");
    expect(estimate?.profile.material).toBe("PLA");
  });

  test("rejects wrong version and source", () => {
    expect(validatePrintEstimate({ ...valid, version: 2 })).toBeNull();
    expect(validatePrintEstimate({ ...valid, source: "guessed" })).toBeNull();
    expect(validatePrintEstimate(null)).toBeNull();
    expect(validatePrintEstimate("pre-sliced")).toBeNull();
  });

  test("rejects implausible dimensions, time and grams", () => {
    expect(validatePrintEstimate({ ...valid, dimensionsMm: { x: 361, y: 240, z: 47 } })).toBeNull();
    expect(validatePrintEstimate({ ...valid, dimensionsMm: { x: 0, y: 10, z: 10 } })).toBeNull();
    expect(validatePrintEstimate({ ...valid, printTimeSeconds: 0 })).toBeNull();
    expect(validatePrintEstimate({ ...valid, printTimeSeconds: 8 * 24 * 3600 })).toBeNull();
    expect(validatePrintEstimate({ ...valid, filaments: [{ colorHex: "#FFCC05", grams: -1 }] })).toBeNull();
    expect(validatePrintEstimate({ ...valid, filaments: [{ colorHex: "#FFCC05", grams: 6000 }] })).toBeNull();
    expect(validatePrintEstimate({ ...valid, filaments: [] })).toBeNull();
  });

  test("rejects bad colour hex, too many filaments and purge over total", () => {
    expect(validatePrintEstimate({ ...valid, filaments: [{ colorHex: "yellow", grams: 10 }] })).toBeNull();
    const many = Array.from({ length: 17 }, () => ({ colorHex: "#FFCC05", grams: 1 }));
    expect(validatePrintEstimate({ ...valid, filaments: many })).toBeNull();
    expect(validatePrintEstimate({ ...valid, primeTowerGrams: 999 })).toBeNull();
    expect(validatePrintEstimate({ ...valid, primeTowerGrams: -1 })).toBeNull();
  });

  test("rejects unknown material and overlong strings", () => {
    expect(validatePrintEstimate({ ...valid, profile: { printer: "Snapmaker U1", material: "TPU" } })).toBeNull();
    expect(validatePrintEstimate({ ...valid, modelId: "x".repeat(121) })).toBeNull();
    expect(validatePrintEstimate({ ...valid, parameterHash: "" })).toBeNull();
  });
});

describe("printEstimateApplies", () => {
  const estimate = validatePrintEstimate(valid)!;
  test("applies only to the profile material at 100 %", () => {
    expect(printEstimateApplies(estimate, "pla", 100)).toBe(true);
    expect(printEstimateApplies(estimate, "PLA", 100)).toBe(true);
    expect(printEstimateApplies(estimate, "petg", 100)).toBe(false);
    expect(printEstimateApplies(estimate, "pla", 150)).toBe(false);
    expect(printEstimateApplies(estimate, "pla", 99)).toBe(false);
  });
});

describe("printEstimateMatchesModel", () => {
  const estimate = validatePrintEstimate(valid)!;
  test("matches the handed-over model, rejects other parameters", () => {
    expect(printEstimateMatchesModel(estimate, metrics)).toBe(true);
    expect(printEstimateMatchesModel(estimate, { ...metrics, widthMm: 256 })).toBe(false);
  });
});

describe("buildPreSlicedQuote", () => {
  const estimate = validatePrintEstimate(valid)!;
  const quote = buildPreSlicedQuote(estimate, defaultSettings, metrics);

  test("prices metadata grams and time from the live settings", () => {
    expect(quote.method).toBe("pre-sliced");
    expect(quote.filamentGrams).toBe(132.5);
    expect(quote.printSeconds).toBe(72960);
    // 132.5 g at 120 kr/kg = 15.90 kr; 20.27 h at 15 kr/h = 304.00 kr.
    expect(quote.breakdown.materialSEK).toBe(15.9);
    expect(quote.breakdown.machineSEK).toBe(304);
    expect(quote.breakdown.totalSEK).toBe(319.9);
    expect(quote.material.pricePerKg).toBe(120);
    expect(quote.breakdown.machineHourlyRate).toBe(15);
  });

  test("keeps per-colour rows, prime tower and metadata dimensions", () => {
    expect(quote.filaments.map((f) => f.hex)).toEqual(["#FFCC05", "#151521"]);
    expect(quote.filaments.reduce((sum, f) => sum + f.materialSEK, 0)).toBeCloseTo(15.9, 2);
    expect(quote.filamentSplitEstimated).toBe(false);
    expect(quote.purgeGrams).toBe(19.8);
    expect(quote.dimensionsMm).toEqual({ widthMm: 148.3, depthMm: 102.5, heightMm: 140.5 });
  });

  test("is labelled pre-calculated in Swedish and English", () => {
    expect(methodText("sv", quote)).toContain("Förberäknat");
    expect(methodText("en", quote)).toContain("Pre-calculated");
  });
});

describe("handoff with printEstimate", () => {
  const message = (printEstimate: unknown) => ({
    type: "brepia:print-service-handoff",
    version: 1,
    file: { name: "ball_buddies.3mf", mimeType: "model/3mf", data: new ArrayBuffer(8) },
    model: { name: "ball buddies" },
    printEstimate,
  });

  test("carries valid metadata through", () => {
    const handoff = parseHandoffMessage(HANDOFF_ORIGIN, message(valid));
    expect(handoff?.printEstimate?.modelId).toBe("ball-buddies");
  });

  test("drops invalid metadata but still accepts the model", () => {
    const handoff = parseHandoffMessage(HANDOFF_ORIGIN, message({ ...valid, printTimeSeconds: -5 }));
    expect(handoff).not.toBeNull();
    expect(handoff?.printEstimate).toBeUndefined();
  });
});
