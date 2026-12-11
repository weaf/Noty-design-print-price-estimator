/**
 * Browser slicing: OrcaSlicer's kernel, compiled to WebAssembly (`three-slicer`),
 * run in the visitor's own browser. Nothing is uploaded to quote a model, so the
 * page keeps working with no server behind it.
 *
 * The print profile starts from the bundled OrcaSlicer preset set closest to the
 * owner's machine — Snapmaker U1 (0.4 nozzle), its "0.20 Standard" process preset
 * and the Snapmaker filament preset for the chosen material — and then every
 * setting from prices.json (infill, walls, layer height, speeds, supports, build
 * volume, filament diameter) is written over it. The grams and print time come
 * back out of the G-code that slice produces.
 *
 * Every entry point returns null rather than throwing: the caller then falls back
 * to the server slice (and, failing that, the geometry estimate).
 */
import type { Settings } from "./pricing.config";

/** Shown on the quote card as "<name> slice". */
export const BROWSER_SLICER_NAME = "OrcaSlicer (WASM)";

/** The bundled OrcaSlicer presets: printer, process, and one filament per material. */
const PRINTER_PROFILE = "Snapmaker U1 (0.4 nozzle)";
const PROCESS_PROFILE = "0.20 Standard @Snapmaker U1 (0.4 nozzle)";
const FILAMENT_PROFILES: Record<string, string> = {
  pla: "Snapmaker PLA @U1",
  petg: "Snapmaker PETG @U1",
  tpu: "Snapmaker TPU 95A @U1",
};
/** Material id -> OrcaSlicer filament family, for a material the owner adds. */
const FILAMENT_TYPES: Record<string, string> = { pla: "PLA", petg: "PETG", tpu: "TPU" };

const SLICE_TIMEOUT_MS = 60_000;

export type BrowserSlice = {
  grams: number;
  metres: number;
  seconds: number;
  slicer: string;
  layers: number;
};

type SlicerClient = Awaited<ReturnType<typeof makeClient>>;

async function makeClient() {
  const { createSlicerClient } = await import("three-slicer/client");
  return createSlicerClient();
}

let clientPromise: Promise<SlicerClient> | null = null;
/** Built preset map, keyed by material plus the settings it was built from. */
let settingsCache: { key: string; value: Promise<Record<string, unknown> | null> } | null = null;

function getClient(): Promise<SlicerClient> {
  if (!clientPromise) {
    const promise = makeClient();
    clientPromise = promise;
    promise.catch(() => {
      if (clientPromise === promise) clientPromise = null;
    });
  }
  return clientPromise;
}

/** Drop the worker — after a timeout it is still busy in WASM and cannot be reused. */
function resetClient() {
  const current = clientPromise;
  clientPromise = null;
  current?.then((client) => client.terminate()).catch(() => {});
}

/**
 * The settings map's own key names — the ones `deriveKernelParams` reads — written
 * over the preset chain so an edit to prices.json really does change the slice.
 */
function overrides(cfg: Settings): Record<string, unknown> {
  const width = cfg.print.extrusionWidthMm;
  const speed = cfg.machine.printSpeedMmS;
  const x = Math.max(10, cfg.buildVolume.xMm);
  const y = Math.max(10, cfg.buildVolume.yMm);
  return {
    layer_height: cfg.machine.layerHeightMm,
    wall_loops: Math.max(1, Math.round(cfg.print.wallCount)),
    sparse_infill_density: Math.max(0, Math.min(100, cfg.print.infillPercent)),
    outer_wall_speed: speed,
    inner_wall_speed: speed,
    sparse_infill_speed: speed,
    internal_solid_infill_speed: speed,
    top_surface_speed: speed,
    initial_layer_speed: cfg.machine.firstLayerSpeedMmS,
    travel_speed: cfg.machine.travelSpeedMmS,
    enable_support: cfg.print.supports,
    support_threshold_angle: cfg.print.supportOverhangDeg,
    filament_diameter: cfg.filamentDiameterMm,
    outer_wall_line_width: width,
    inner_wall_line_width: width,
    sparse_infill_line_width: width,
    internal_solid_infill_line_width: width,
    support_line_width: width,
    printable_area: [
      [0, 0],
      [x, 0],
      [x, y],
      [0, y],
    ],
    printable_height: Math.max(10, cfg.buildVolume.zMm),
  };
}

/** Identifies the settings a preset map was built from, so an edit rebuilds it. */
function settingsKey(cfg: Settings, materialId: string): string {
  return JSON.stringify([materialId, overrides(cfg)]);
}

async function buildSettings(cfg: Settings, materialId: string): Promise<Record<string, unknown> | null> {
  const s = await import("three-slicer/settings");
  const [processes, filaments] = await Promise.all([s.processPresets(), s.filamentPresets()]);

  let settings = s.applyPreset({}, s.printerSettings(PRINTER_PROFILE), s.printerKeys);
  settings = s.applyPreset(settings, processes.settingsFor(PROCESS_PROFILE), processes.keys);

  const wanted = FILAMENT_PROFILES[materialId];
  const family = FILAMENT_TYPES[materialId];
  const filamentName =
    (wanted && filaments.listFor(PRINTER_PROFILE).some((f) => f.name === wanted) ? wanted : null) ??
    filaments.listFor(PRINTER_PROFILE).find((f) => family && f.type === family)?.name ??
    null;
  if (!filamentName) return null;

  settings = s.applyPreset(settings, filaments.settingsFor(filamentName), filaments.keys);
  // The owner's own settings win over every bundled preset value.
  return { ...settings, ...overrides(cfg) } as Record<string, unknown>;
}

function settingsFor(cfg: Settings, materialId: string): Promise<Record<string, unknown> | null> {
  const key = settingsKey(cfg, materialId);
  if (settingsCache?.key === key) return settingsCache.value;
  const value = buildSettings(cfg, materialId).catch(() => null);
  settingsCache = { key, value };
  return value;
}

/**
 * Slice a binary STL in the browser and read grams and print time back out of
 * the G-code. `settings` is the live prices.json, so its print settings and the
 * chosen material's density are what the slice is made with.
 */
export async function sliceInBrowser(
  stl: ArrayBuffer,
  settings: Settings,
  materialId: string,
): Promise<BrowserSlice | null> {
  if (typeof window === "undefined" || !stl.byteLength) return null;
  const densityGcm3 =
    settings.materials.find((material) => material.id === materialId)?.densityGcm3 ??
    settings.materials[0]?.densityGcm3 ??
    1.24;
  try {
    const [preset, settingsApi, gcodeApi] = await Promise.all([
      settingsFor(settings, materialId),
      import("three-slicer/settings"),
      import("three-slicer-viewer/gcode"),
    ]);
    if (!preset) return null;

    const params = settingsApi.deriveKernelParams(preset) as Record<string, unknown>;
    const diameter = Number(params.filament_diameter) || 1.75;
    const client = await getClient();

    const result = await Promise.race([
      client.slice(stl, params),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), SLICE_TIMEOUT_MS)),
    ]);
    if (!result || result.error || !result.gcode) {
      if (!result) resetClient();
      return null;
    }

    // The figures come from the G-code itself: the extruded length is summed out
    // of the E moves, the seconds are the kernel's motion estimate for those moves.
    const parsed = gcodeApi.parseGcode(result.gcode, { filamentDiameter: diameter });
    const filamentMm = parsed.stats.filament_mm;
    const seconds = Number(result.stats.time_estimate);
    if (!Number.isFinite(filamentMm) || filamentMm <= 0) return null;
    if (!Number.isFinite(seconds) || seconds <= 0) return null;

    const extrudedMm3 = filamentMm * Math.PI * (diameter / 2) ** 2;
    const grams = (extrudedMm3 / 1000) * densityGcm3;
    if (!Number.isFinite(grams) || grams <= 0) return null;

    return {
      grams,
      metres: filamentMm / 1000,
      seconds,
      slicer: BROWSER_SLICER_NAME,
      layers: parsed.stats.layers,
    };
  } catch {
    return null;
  }
}
