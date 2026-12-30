import { defaultSettings, type Settings } from "./pricing.config";

/** Geometry measurements taken from the uploaded mesh, in millimetres. */
export type MeshMetrics = {
  volumeMm3: number;
  surfaceAreaMm2: number;
  /** downward-facing area that is off the build plate — the part that needs support */
  overhangAreaMm2: number;
  heightMm: number;
  widthMm: number;
  depthMm: number;
  triangles: number;
};

/** Which way the numbers were produced: a real slice, or the geometry estimate. */
/** "pre-sliced": numbers from validated pre-sliced metadata, not sliced here. */
export type QuoteMethod = "slicer" | "estimate" | "pre-sliced";

/**
 * What the customer sees. Deliberately carries no print settings — only the
 * chosen material's name and price per kg, the machine's hourly rate, the
 * numbers on the quote and the resulting price components, so the breakdown
 * can show both rates next to their totals.
 */
export type Quote = {
  currency: string;
  material: { id: string; name: string; pricePerKg: number };
  scalePercent: number;
  /** "slicer" when a real slicer produced the grams and seconds. */
  method: QuoteMethod;
  /** Short label for the quote card, e.g. "CuraEngine 5.14 slice". */
  methodLabel: string;
  /** Slicer name when method is "slicer", for the localised label. */
  slicerName: string | null;
  /** Failure reason code when method is "estimate", for the localised label. */
  estimateReason: string | null;
  dimensionsMm: { widthMm: number; depthMm: number; heightMm: number };
  filamentGrams: number;
  filamentMetres: number;
  /**
   * Per-colour split when the model carries filament colours, in palette
   * order. Grams/metres come from the slicer's per-tool statistics when it
   * reported them; otherwise the total is distributed by coloured surface
   * area and `filamentSplitEstimated` says so. Empty for uncoloured models.
   * More than sixteen colours aggregate the smallest into one entry with
   * `hex: null` ("other colours").
   */
  filaments: { hex: string | null; grams: number; metres: number; materialSEK: number }[];
  filamentSplitEstimated: boolean;
  /** Prime-tower / purge grams inside the filament total, when the slicer reported them. */
  purgeGrams: number;
  printSeconds: number;
  breakdown: {
    materialSEK: number;
    machineSEK: number;
    totalSEK: number;
    /** machine time rate behind machineSEK, kr/h, from prices.json */
    machineHourlyRate: number;
  };
};

const round = (n: number, digits = 2) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Uniformly scale mesh measurements: areas go with s², volume with s³. */
export function scaleMetrics(raw: MeshMetrics, factor: number): MeshMetrics {
  const s = factor;
  return {
    volumeMm3: raw.volumeMm3 * s ** 3,
    surfaceAreaMm2: raw.surfaceAreaMm2 * s ** 2,
    overhangAreaMm2: raw.overhangAreaMm2 * s ** 2,
    heightMm: raw.heightMm * s,
    widthMm: raw.widthMm * s,
    depthMm: raw.depthMm * s,
    triangles: raw.triangles,
  };
}

export type QuoteInput = {
  metrics: MeshMetrics;
  settings?: Settings;
  materialId?: string;
  /** uniform model scale, 100 = as uploaded */
  scalePercent?: number;
  /** real slicer output; when present it replaces the geometry-derived numbers */
  sliced?: {
    grams: number;
    metres: number;
    seconds: number;
    slicer: string;
    /** per-tool grams/metres in palette order, when the slice was painted */
    filaments?: { grams: number; metres: number }[] | null;
    purgeGrams?: number;
  } | null;
  /** palette colours with coloured-area shares, for the per-colour split */
  colors?: { hex: string; share: number }[] | null;
  /** why there is no slice, shown with the estimate label when sliced is absent */
  estimateReason?: string | null;
  /** the sliced numbers came from pre-sliced metadata, not a slice here */
  preSliced?: boolean;
  /** dimensions to show instead of the scaled mesh metrics (pre-sliced) */
  dimensionsMm?: { widthMm: number; depthMm: number; heightMm: number };
};

/**
 * Turn mesh measurements into a quote: grams of filament, print time and SEK.
 *
 * When the server managed a real slice, its grams and seconds are used as they
 * are. Otherwise the fallback model applies: a solid shell of `wallCount`
 * extrusion widths just inside the surface, the remaining interior at
 * `infillPercent`, plus support material on overhangs. Time comes from that
 * extruded volume at the machine's effective flow rate, plus a fixed cost per
 * layer. Price is material + machine time, with no minimum charge.
 */
export function buildQuote(input: QuoteInput): Quote {
  const cfg = input.settings ?? defaultSettings;
  const material =
    cfg.materials.find((m) => m.id === input.materialId) ?? cfg.materials[0] ?? defaultSettings.materials[0];

  const scalePercent = clamp(Number.isFinite(input.scalePercent) ? (input.scalePercent as number) : 100, 10, 500);
  const raw = input.metrics;
  const scaled = scaleMetrics(
    {
      volumeMm3: Number.isFinite(raw.volumeMm3) ? Math.max(0, raw.volumeMm3) : 0,
      surfaceAreaMm2: Number.isFinite(raw.surfaceAreaMm2) ? Math.max(0, raw.surfaceAreaMm2) : 0,
      overhangAreaMm2: Number.isFinite(raw.overhangAreaMm2) ? Math.max(0, raw.overhangAreaMm2) : 0,
      heightMm: Number.isFinite(raw.heightMm) ? Math.max(0, raw.heightMm) : 0,
      widthMm: Number.isFinite(raw.widthMm) ? Math.max(0, raw.widthMm) : 0,
      depthMm: Number.isFinite(raw.depthMm) ? Math.max(0, raw.depthMm) : 0,
      triangles: raw.triangles,
    },
    scalePercent / 100,
  );

  const volume = scaled.volumeMm3;
  const surfaceArea = scaled.surfaceAreaMm2;
  const overhangArea = scaled.overhangAreaMm2;
  const height = scaled.heightMm;

  const wallThickness = cfg.print.wallCount * cfg.print.extrusionWidthMm;
  const shellVolume = Math.min(volume, surfaceArea * wallThickness);
  const interiorVolume = Math.max(0, volume - shellVolume);
  const infillVolume = interiorVolume * (cfg.print.infillPercent / 100);

  const supportVolume = cfg.print.supports
    ? Math.min(
        overhangArea * height * cfg.print.supportHeightFactor * (cfg.print.supportDensityPercent / 100),
        volume * cfg.print.maxSupportFraction,
      )
    : 0;

  const extrudedMm3 = clamp(shellVolume + infillVolume + supportVolume, 0, Math.max(volume, 1) * 3);

  const estimatedGrams = (extrudedMm3 / 1000) * material.densityGcm3;
  const filamentArea = Math.PI * (cfg.filamentDiameterMm / 2) ** 2;
  const estimatedMetres = extrudedMm3 / filamentArea / 1000;

  const layers = Math.max(1, Math.ceil(height / cfg.machine.layerHeightMm));
  const estimatedSeconds = extrudedMm3 / cfg.machine.effectiveFlowMm3s + layers * cfg.machine.layerChangeSec;

  // A real slice wins over the geometry estimate whenever the server has one.
  const sliced = input.sliced && input.sliced.grams > 0 && input.sliced.seconds > 0 ? input.sliced : null;
  const filamentGrams = sliced ? sliced.grams : estimatedGrams;
  const filamentMetres = sliced ? sliced.metres : estimatedMetres;
  const printSeconds = sliced ? sliced.seconds : estimatedSeconds;

  const materialSEK = round((filamentGrams / 1000) * material.pricePerKg);
  const machineSEK = round((printSeconds / 3600) * cfg.machine.hourlyRate);
  const totalSEK = round(materialSEK + machineSEK);

  // Per-colour split. The slicer's per-tool figures win; without them (the
  // geometry estimate, or more colours than painting supports) the total is
  // distributed by coloured surface area and labelled as estimated.
  const colorList = (input.colors ?? []).filter((c) => c.share > 0);
  let filaments: Quote["filaments"] = [];
  let filamentSplitEstimated = false;
  if (colorList.length > 0 && (input.colors?.length ?? 0) > 0) {
    const perTool = sliced?.filaments;
    const usePerTool =
      !!perTool && perTool.length > 0 && perTool.some((f) => f.grams > 0);
    const entries = (input.colors ?? []).map((color, i) => {
      const grams = usePerTool ? (perTool[i]?.grams ?? 0) : filamentGrams * color.share;
      const metres = usePerTool ? (perTool[i]?.metres ?? 0) : filamentMetres * color.share;
      return { hex: color.hex as string | null, grams, metres, materialSEK: (grams / 1000) * material.pricePerKg };
    }).filter((e) => e.grams > 0.001);
    filamentSplitEstimated = !usePerTool && entries.length > 1;
    // Keep the list readable: past sixteen colours the smallest aggregate.
    let shown = entries;
    if (entries.length > 16) {
      const sorted = [...entries].sort((a, b) => b.grams - a.grams);
      const rest = sorted.slice(15);
      shown = [
        ...sorted.slice(0, 15),
        {
          hex: null,
          grams: rest.reduce((sum, e) => sum + e.grams, 0),
          metres: rest.reduce((sum, e) => sum + e.metres, 0),
          materialSEK: rest.reduce((sum, e) => sum + e.materialSEK, 0),
        },
      ];
    }
    filaments = shown.map((e) => ({
      hex: e.hex,
      grams: round(e.grams, 1),
      metres: round(e.metres, 2),
      materialSEK: round(e.materialSEK),
    }));
    // Rounded parts must sum to the rounded material total: the largest
    // entry absorbs the öre difference.
    if (filaments.length > 1) {
      const diff = round(materialSEK - filaments.reduce((sum, f) => sum + f.materialSEK, 0));
      if (diff !== 0) {
        const largest = filaments.reduce((a, b) => (b.materialSEK > a.materialSEK ? b : a));
        largest.materialSEK = round(largest.materialSEK + diff);
      }
    }
  }

  return {
    currency: cfg.currency,
    material: { id: material.id, name: material.name, pricePerKg: material.pricePerKg },
    scalePercent,
    method: sliced ? (input.preSliced ? "pre-sliced" : "slicer") : "estimate",
    slicerName: sliced ? sliced.slicer : null,
    estimateReason: sliced ? null : (input.estimateReason ?? null),
    methodLabel: sliced
      ? input.preSliced
        ? "Pre-calculated (pre-sliced)"
        : `${sliced.slicer} slice`
      : input.estimateReason
        ? `Geometry estimate — ${input.estimateReason}`
        : "Geometry estimate",
    dimensionsMm: input.dimensionsMm
      ? {
          widthMm: round(input.dimensionsMm.widthMm, 1),
          depthMm: round(input.dimensionsMm.depthMm, 1),
          heightMm: round(input.dimensionsMm.heightMm, 1),
        }
      : {
          widthMm: round(scaled.widthMm, 1),
          depthMm: round(scaled.depthMm, 1),
          heightMm: round(scaled.heightMm, 1),
        },
    filamentGrams: round(filamentGrams, 1),
    filamentMetres: round(filamentMetres, 2),
    filaments,
    filamentSplitEstimated,
    purgeGrams: round(sliced?.purgeGrams ?? 0, 1),
    printSeconds: Math.round(printSeconds),
    breakdown: {
      materialSEK,
      machineSEK,
      totalSEK,
      machineHourlyRate: cfg.machine.hourlyRate,
    },
  };
}
