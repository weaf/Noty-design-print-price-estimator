import { buildQuote, type MeshMetrics, type Quote } from "./estimate";
import type { Settings } from "./pricing.config";

/**
 * Pre-sliced print estimate metadata (handoff protocol v1 extension).
 *
 * A sender that has already sliced a model with the standard parameters or
 * a named preset may attach the result to the handoff, so the quote can be
 * shown instantly without slicing again in the visitor's browser. The
 * sender must only attach it on an exact parameter match. Everything here
 * is validated strictly: anything malformed or implausible is dropped and
 * the model is sliced as usual — metadata must never silently produce a
 * wrong price. Prices are always computed from prices.json, never taken
 * from the metadata.
 */
export interface PrintEstimate {
  version: 1;
  source: "pre-sliced";
  modelId: string;
  presetName?: string;
  parameterHash: string;
  dimensionsMm: { x: number; y: number; z: number };
  printTimeSeconds: number;
  filaments: { colorHex: string; grams: number }[];
  primeTowerGrams?: number;
  profile: { printer: string; material: string };
}

/** Build volume of the machine the presets target; a pre-sliced plate fits it. */
const MAX_DIMENSION_MM = 270;
const MAX_PRINT_SECONDS = 7 * 24 * 3600;
const MAX_TOTAL_GRAMS = 5000;
const MAX_FILAMENTS = 16;
const MATERIALS = ["PLA", "PETG"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function boundedString(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && value.trim() !== "" && value.length <= maxLength ? value : null;
}

function finiteIn(value: unknown, minExclusive: number, maxInclusive: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > minExclusive && value <= maxInclusive
    ? value
    : null;
}

/**
 * Validate untrusted printEstimate metadata. Returns the typed estimate
 * when every field is well-formed and plausible, otherwise null (the
 * caller then slices as usual, with no error shown to the visitor).
 */
export function validatePrintEstimate(value: unknown): PrintEstimate | null {
  if (!isRecord(value)) return null;
  if (value.version !== 1 || value.source !== "pre-sliced") return null;

  const modelId = boundedString(value.modelId, 120);
  const parameterHash = boundedString(value.parameterHash, 128);
  if (!modelId || !parameterHash) return null;
  const presetName =
    value.presetName === undefined ? undefined : boundedString(value.presetName, 80);
  if (value.presetName !== undefined && !presetName) return null;

  if (!isRecord(value.dimensionsMm)) return null;
  const x = finiteIn(value.dimensionsMm.x, 0, MAX_DIMENSION_MM);
  const y = finiteIn(value.dimensionsMm.y, 0, MAX_DIMENSION_MM);
  const z = finiteIn(value.dimensionsMm.z, 0, MAX_DIMENSION_MM);
  if (x === null || y === null || z === null) return null;

  const printTimeSeconds = finiteIn(value.printTimeSeconds, 0, MAX_PRINT_SECONDS);
  if (printTimeSeconds === null) return null;

  if (!Array.isArray(value.filaments) || value.filaments.length < 1 || value.filaments.length > MAX_FILAMENTS) {
    return null;
  }
  const filaments: PrintEstimate["filaments"] = [];
  let totalGrams = 0;
  for (const entry of value.filaments) {
    if (!isRecord(entry)) return null;
    if (typeof entry.colorHex !== "string" || !/^#[0-9a-fA-F]{6}$/.test(entry.colorHex)) return null;
    const grams = finiteIn(entry.grams, 0, MAX_TOTAL_GRAMS);
    if (grams === null) return null;
    totalGrams += grams;
    filaments.push({ colorHex: entry.colorHex.toUpperCase(), grams });
  }
  if (totalGrams > MAX_TOTAL_GRAMS) return null;

  let primeTowerGrams: number | undefined;
  if (value.primeTowerGrams !== undefined) {
    const purge = finiteIn(value.primeTowerGrams, -1, totalGrams);
    if (purge === null || purge < 0) return null;
    primeTowerGrams = purge;
  }

  if (!isRecord(value.profile)) return null;
  const printer = boundedString(value.profile.printer, 80);
  const materialRaw = boundedString(value.profile.material, 20);
  if (!printer || !materialRaw) return null;
  const material = materialRaw.toUpperCase();
  if (!MATERIALS.includes(material)) return null;

  return {
    version: 1,
    source: "pre-sliced",
    modelId,
    ...(presetName ? { presetName } : {}),
    parameterHash,
    dimensionsMm: { x, y, z },
    printTimeSeconds,
    filaments,
    ...(primeTowerGrams !== undefined ? { primeTowerGrams } : {}),
    profile: { printer, material },
  };
}

/**
 * Whether the metadata still describes what the visitor is asking for.
 * Any other material, or any scale but 100 %, means the pre-sliced numbers
 * no longer hold and a real slice must run instead.
 */
export function printEstimateApplies(
  estimate: PrintEstimate,
  materialIdOrName: string,
  scalePercent: number,
): boolean {
  return scalePercent === 100 && materialIdOrName.toUpperCase() === estimate.profile.material;
}

/**
 * Cross-check the metadata dimensions against the parsed model. A mismatch
 * means the metadata belongs to other parameters than the file that was
 * handed over, so it must not be trusted for the price.
 */
export function printEstimateMatchesModel(estimate: PrintEstimate, metrics: MeshMetrics): boolean {
  const pairs: [number, number][] = [
    [estimate.dimensionsMm.x, metrics.widthMm],
    [estimate.dimensionsMm.y, metrics.depthMm],
    [estimate.dimensionsMm.z, metrics.heightMm],
  ];
  return pairs.every(([meta, actual]) => Math.abs(meta - actual) <= Math.max(2, actual * 0.02));
}

/**
 * Build the quote from validated metadata. Grams per colour, prime tower,
 * time and dimensions come from the metadata; metres are derived from the
 * material density, and every price from the live settings (prices.json).
 */
export function buildPreSlicedQuote(
  estimate: PrintEstimate,
  settings: Settings,
  metrics: MeshMetrics,
): Quote {
  const material =
    settings.materials.find((m) => m.id.toUpperCase() === estimate.profile.material) ??
    settings.materials[0];
  const filamentArea = Math.PI * (settings.filamentDiameterMm / 2) ** 2;
  const metresFor = (grams: number) => (grams / material.densityGcm3) * 1000 / filamentArea / 1000;
  const totalGrams = estimate.filaments.reduce((sum, f) => sum + f.grams, 0);
  return buildQuote({
    metrics,
    settings,
    materialId: material.id,
    scalePercent: 100,
    preSliced: true,
    dimensionsMm: {
      widthMm: estimate.dimensionsMm.x,
      depthMm: estimate.dimensionsMm.y,
      heightMm: estimate.dimensionsMm.z,
    },
    sliced: {
      grams: totalGrams,
      metres: metresFor(totalGrams),
      seconds: estimate.printTimeSeconds,
      slicer: "OrcaSlicer",
      filaments: estimate.filaments.map((f) => ({ grams: f.grams, metres: metresFor(f.grams) })),
      purgeGrams: estimate.primeTowerGrams ?? 0,
    },
    colors: estimate.filaments.map((f) => ({ hex: f.colorHex, share: f.grams / totalGrams })),
  });
}
