/**
 * Every rate and print setting a quote uses, in one place.
 *
 * The live values come from `prices.json` — a file the owner edits on /settings
 * and commits to the repository. This module holds the shape of that file, the
 * address it is read from, the cache lifetime, and the shipped defaults that are
 * used when the file is missing, stale or unreadable.
 */

/** Bumped only when the file's shape changes in a way old files cannot satisfy. */
export const PRICES_JSON_VERSION = 1;

/**
 * The one place the settings file's address is written down. Moving the file —
 * to the raw GitHub URL, say — is a change to this line and nothing else.
 */
export const PRICES_JSON_URL =
  "https://raw.githubusercontent.com/weaf/Noty-design-print-price-estimator/main/prices.json";

/** How long a loaded file is trusted before the page fetches it again. */
export const PRICES_CACHE_MINUTES = 30;

export type Material = {
  id: string;
  name: string;
  /** g per cm³ */
  densityGcm3: number;
  /** what the owner pays for filament */
  pricePerKg: number;
};

export type Settings = {
  version: number;
  currency: string;
  materials: Material[];
  filamentDiameterMm: number;
  print: {
    infillPercent: number;
    wallCount: number;
    extrusionWidthMm: number;
    /** whether the machine prints support at all */
    supports: boolean;
    /** faces steeper than this (measured from horizontal) need support */
    supportOverhangDeg: number;
    supportDensityPercent: number;
    /** average support column height, as a fraction of model height */
    supportHeightFactor: number;
    /** never let support material exceed this share of the model */
    maxSupportFraction: number;
  };
  machine: {
    /** machine time billed per hour of printing */
    hourlyRate: number;
    /**
     * Sustained volumetric throughput of the printer, mm³/s — used only by the
     * geometry-estimate fallback to turn extruded volume into print time.
     * Calibrated 2026-12-27 against real OrcaSlicer slices of the sample
     * models at these settings: cylinder 17,9 g / 1 h 7 min, torus 15,7 g /
     * 1 h 19 min, torus at 200 % 90,4 g / 7 h 32 min and a 60×40×25 mm box
     * 23,7 g / 1 h 32 min all imply 2,7–3,6 mm³/s actually extruded. The old
     * value 9 mm³/s made fallback quotes for large models far too cheap.
     */
    effectiveFlowMm3s: number;
    layerHeightMm: number;
    /** fixed cost of each layer change: travel, z-hop, acceleration */
    layerChangeSec: number;
    /** how fast the owner's machine actually prints, mm/s — fed to the slicer */
    printSpeedMmS: number;
    /** first layer runs slower for adhesion, mm/s */
    firstLayerSpeedMmS: number;
    /** non-printing moves, mm/s */
    travelSpeedMmS: number;
  };
  /** the printer's build volume, mm — fed to the slicer as its printable area */
  buildVolume: { xMm: number; yMm: number; zMm: number };
  minimumOrder: number;
};

/** The shipped values: what a page with no prices.json falls back to. Kept in
 * sync with the live prices.json so the fallback never jumps to other prices. */
export const defaultSettings: Settings = {
  version: PRICES_JSON_VERSION,
  currency: "SEK",
  materials: [
    { id: "pla", name: "PLA", densityGcm3: 1.24, pricePerKg: 100 },
    { id: "petg", name: "PETG", densityGcm3: 1.24, pricePerKg: 100 },
    { id: "tpu", name: "TPU", densityGcm3: 1.21, pricePerKg: 450 },
  ],
  filamentDiameterMm: 1.75,
  print: {
    infillPercent: 20,
    wallCount: 3,
    extrusionWidthMm: 0.45,
    supports: true,
    supportOverhangDeg: 45,
    supportDensityPercent: 15,
    supportHeightFactor: 0.3,
    maxSupportFraction: 0.35,
  },
  machine: {
    hourlyRate: 15,
    effectiveFlowMm3s: 3.2,
    layerHeightMm: 0.2,
    layerChangeSec: 3.5,
    printSpeedMmS: 50,
    firstLayerSpeedMmS: 20,
    travelSpeedMmS: 150,
  },
  buildVolume: { xMm: 270, yMm: 270, zMm: 270 },
  minimumOrder: 50,
};

const num = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const str = (value: unknown, fallback: string) =>
  typeof value === "string" && value.trim() ? value.trim() : fallback;

const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);

const obj = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/**
 * Merge whatever the file holds over the shipped defaults, ignoring junk — so a
 * half-edited or older prices.json still produces a usable quote.
 */
export function normaliseSettings(raw: unknown): Settings {
  const source = obj(raw);
  const d = defaultSettings;

  const materialsRaw = Array.isArray(source.materials) ? source.materials : null;
  const materials: Material[] = [];
  for (const entry of materialsRaw ?? []) {
    const m = obj(entry);
    const name = str(m.name, "");
    if (!name) continue;
    const id = str(m.id, "").toLowerCase().replace(/[^a-z0-9-]/g, "") || `m${materials.length + 1}`;
    if (materials.some((existing) => existing.id === id)) continue;
    materials.push({
      id,
      name,
      densityGcm3: num(m.densityGcm3, 1.24),
      pricePerKg: num(m.pricePerKg, d.materials[0]?.pricePerKg ?? 100),
    });
  }

  const print = obj(source.print);
  const machine = obj(source.machine);
  const build = obj(source.buildVolume);

  return {
    version: num(source.version, d.version),
    currency: str(source.currency, d.currency),
    materials: materials.length ? materials : d.materials.map((m) => ({ ...m })),
    filamentDiameterMm: num(source.filamentDiameterMm, d.filamentDiameterMm),
    print: {
      infillPercent: num(print.infillPercent, d.print.infillPercent),
      wallCount: num(print.wallCount, d.print.wallCount),
      extrusionWidthMm: num(print.extrusionWidthMm, d.print.extrusionWidthMm),
      supports: bool(print.supports, d.print.supports),
      supportOverhangDeg: num(print.supportOverhangDeg, d.print.supportOverhangDeg),
      supportDensityPercent: num(print.supportDensityPercent, d.print.supportDensityPercent),
      supportHeightFactor: num(print.supportHeightFactor, d.print.supportHeightFactor),
      maxSupportFraction: num(print.maxSupportFraction, d.print.maxSupportFraction),
    },
    machine: {
      hourlyRate: num(machine.hourlyRate, d.machine.hourlyRate),
      effectiveFlowMm3s: num(machine.effectiveFlowMm3s, d.machine.effectiveFlowMm3s),
      layerHeightMm: num(machine.layerHeightMm, d.machine.layerHeightMm),
      layerChangeSec: num(machine.layerChangeSec, d.machine.layerChangeSec),
      printSpeedMmS: num(machine.printSpeedMmS, d.machine.printSpeedMmS),
      firstLayerSpeedMmS: num(machine.firstLayerSpeedMmS, d.machine.firstLayerSpeedMmS),
      travelSpeedMmS: num(machine.travelSpeedMmS, d.machine.travelSpeedMmS),
    },
    buildVolume: {
      xMm: num(build.xMm, d.buildVolume.xMm),
      yMm: num(build.yMm, d.buildVolume.yMm),
      zMm: num(build.zMm, d.buildVolume.zMm),
    },
    minimumOrder: num(source.minimumOrder, d.minimumOrder),
  };
}

/** The file as the owner downloads it: normalised, versioned, two-space indented. */
export function pricesJson(settings: Settings): string {
  return `${JSON.stringify(normaliseSettings(settings), null, 2)}\n`;
}

/** The public page may show a material's name and price — never its density. */
export type PublicMaterial = { id: string; name: string; pricePerKg: number };

export function publicMaterials(settings: Settings): PublicMaterial[] {
  return settings.materials.map((m) => ({ id: m.id, name: m.name, pricePerKg: m.pricePerKg }));
}
