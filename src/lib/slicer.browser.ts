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
 * Slicing never throws to the caller: it resolves with either the slice or a
 * named failure reason, and the caller falls back to the geometry estimate,
 * labelled as an estimate with the reason shown.
 *
 * Only one slice runs at a time and only the newest queued request is kept:
 * the worker answers requests FIFO, so queueing every slider tick would make
 * the final slice wait behind stale ones and blow the timeout. A superseded
 * request resolves immediately with reason "superseded".
 *
 * The grams and seconds come from the kernel's own stats (filament_mm,
 * time_estimate), and layers are discarded as they stream (onLayer) instead
 * of being buffered and re-parsed from the assembled G-code — for a large
 * model that G-code is tens of megabytes the quote never needs.
 */
import { resolveSliceSeconds } from "./gcode-time";
import type { Settings } from "./pricing.config";
import type { SliceProgressUpdate } from "./slice-progress";

export type { SliceProgressUpdate };

/** Shown on the quote card as "<name> slice". */
export const BROWSER_SLICER_NAME = "OrcaSlicer (WASM)";

/** The bundled OrcaSlicer presets: printer, process, and one filament per material. */
const PRINTER_PROFILE = "Snapmaker U1 (0.4 nozzle)";
const PROCESS_PROFILE = "0.20 Standard @Snapmaker U1 (0.4 nozzle)";
const FILAMENT_PROFILES: Record<string, string> = {
  pla: "Snapmaker PLA @U1",
  petg: "Snapmaker PETG @U1",
};
/** Material id -> OrcaSlicer filament family, for a material the owner adds. */
const FILAMENT_TYPES: Record<string, string> = { pla: "PLA", petg: "PETG" };

/**
 * How long a slice may run before the quote falls back to the geometry
 * estimate. Measured 2026-12-28 with a painted print-layout fixture
 * (24 parts, 10 colours, ~123k triangles): 108 s headless at 361×240 mm,
 * 62 s squeezed inside the bed, 40 s unpainted, 25 s at low triangle
 * count — the painted path and the footprint drive the time, and a
 * visitor's browser is slower than the probe. Models larger than the
 * build volume are not sliced at all (see exceedsBuildVolume); what
 * remains is a genuinely large in-bed model, which gets two minutes
 * before the labelled estimate takes over.
 */
const SLICE_TIMEOUT_MS = 120_000;

/**
 * Whether the model, at the chosen scale and in its uploaded orientation,
 * exceeds the printer's build volume on any axis. Such a plate cannot be
 * printed as one piece, and slicing it anyway only burns minutes in the
 * visitor's browser before the timeout (the 361×240 mm ball-buddies print
 * layout, 2026-12-28) — so the quote goes straight to the geometry
 * estimate with this as the named reason.
 */
export function exceedsBuildVolume(
  dimensionsMm: { widthMm: number; depthMm: number; heightMm: number },
  buildVolume: { xMm: number; yMm: number; zMm: number },
): boolean {
  return (
    dimensionsMm.widthMm > buildVolume.xMm ||
    dimensionsMm.depthMm > buildVolume.yMm ||
    dimensionsMm.heightMm > buildVolume.zMm
  );
}

export type BrowserSlice = {
  grams: number;
  metres: number;
  seconds: number;
  slicer: string;
  layers: number;
  /**
   * Per-tool grams/metres in palette order when the model was painted
   * (tool 0 is palette slot 0). Prime-tower/purge filament is already
   * inside these figures; `purgeGrams` says how much of the total it is.
   */
  filaments: { grams: number; metres: number }[] | null;
  purgeGrams: number;
};

/** Facet painting to load before slicing a coloured model (see colors.ts). */
export type SlicePaint = { facets: Int32Array; hex: string; extruderCount: number };

/** Why a slice did not happen, in terms the quote card can show. */
export type SliceFailureReason =
  | "too-large"
  | "timeout"
  | "slicer-error"
  | "no-preset"
  | "empty-result"
  | "unavailable"
  | "superseded";

export type SliceFailure = { reason: SliceFailureReason; detail?: string };

export type SliceOutcome = { slice: BrowserSlice | null; failure: SliceFailure | null };

const failed = (reason: SliceFailureReason, detail?: string): SliceOutcome => ({
  slice: null,
  failure: detail ? { reason, detail } : { reason },
});

/** Short plain-language explanation of a failure, for the quote card. */
export function sliceFailureText(failure: SliceFailure): string {
  switch (failure.reason) {
    case "too-large":
      return "the model does not fit the build volume in this orientation";
    case "timeout":
      return "the slicer timed out";
    case "slicer-error":
      return failure.detail ? `the slicer reported an error (${failure.detail})` : "the slicer reported an error";
    case "no-preset":
      return "no slicer preset matches this material";
    case "empty-result":
      return "the slicer returned no filament or time for this model";
    case "unavailable":
      return "the slicer could not start in this browser";
    case "superseded":
      return "a newer quote replaced this one";
  }
}

type SlicerClient = Awaited<ReturnType<typeof makeClient>>;

async function makeClient() {
  const { createSlicerClient } = await import("three-slicer/client");
  return createSlicerClient();
}

let clientPromise: Promise<SlicerClient> | null = null;
/** Built preset map, keyed by material plus the settings it was built from. */
let settingsCache: { key: string; value: Promise<Record<string, unknown>> } | null = null;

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

async function buildSettings(cfg: Settings, materialId: string): Promise<Record<string, unknown>> {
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
  if (!filamentName) throw new Error(`no filament preset for material "${materialId}"`);

  settings = s.applyPreset(settings, filaments.settingsFor(filamentName), filaments.keys);
  // The owner's own settings win over every bundled preset value.
  return { ...settings, ...overrides(cfg) } as Record<string, unknown>;
}

function settingsFor(cfg: Settings, materialId: string): Promise<Record<string, unknown>> {
  const key = settingsKey(cfg, materialId);
  if (settingsCache?.key === key) return settingsCache.value;
  const value = buildSettings(cfg, materialId);
  settingsCache = { key, value };
  // A failed preset build must not poison the cache for the next attempt.
  value.catch(() => {
    if (settingsCache?.value === value) settingsCache = null;
  });
  return value;
}

/**
 * Slice a binary STL in the browser and read grams and print time back from
 * the kernel's stats. `settings` is the live prices.json, so its print
 * settings and the chosen material's density are what the slice is made with.
 *
 * Latest-wins: while a slice runs, at most one further request is queued and
 * a newer call supersedes it, so the worker never chews through stale quotes.
 */
export function sliceInBrowser(
  stl: ArrayBuffer,
  settings: Settings,
  materialId: string,
  paint?: SlicePaint | null,
  onProgress?: (progress: SliceProgressUpdate) => void,
): Promise<SliceOutcome> {
  if (typeof window === "undefined" || !stl.byteLength) {
    return Promise.resolve(failed("unavailable"));
  }
  // Feedback starts now, even if this request queues behind a running slice.
  onProgress?.({ phase: "preparing", fraction: null });
  return new Promise<SliceOutcome>((resolve) => {
    const request: QueuedSlice = {
      stl,
      settings,
      materialId,
      paint: paint ?? null,
      onProgress: onProgress ?? null,
      resolve,
    };
    if (sliceRunning) {
      queuedSlice?.resolve(failed("superseded"));
      queuedSlice = request;
      return;
    }
    void runSlice(request);
  });
}

type QueuedSlice = {
  stl: ArrayBuffer;
  settings: Settings;
  materialId: string;
  paint: SlicePaint | null;
  onProgress: ((progress: SliceProgressUpdate) => void) | null;
  resolve: (outcome: SliceOutcome) => void;
};

/**
 * Whether the worker's selector currently holds painting. Selector state
 * persists between slices, so an unpainted model after a painted one must
 * clear it — otherwise the old colours would slice into the new quote.
 */
let paintLoaded = false;

let sliceRunning = false;
let queuedSlice: QueuedSlice | null = null;

async function runSlice(request: QueuedSlice): Promise<void> {
  sliceRunning = true;
  try {
    request.resolve(
      await sliceOnce(request.stl, request.settings, request.materialId, request.paint, request.onProgress),
    );
  } catch (err) {
    request.resolve(failed("slicer-error", err instanceof Error ? err.message : String(err)));
  } finally {
    sliceRunning = false;
    const next = queuedSlice;
    queuedSlice = null;
    if (next) void runSlice(next);
  }
}

async function sliceOnce(
  stl: ArrayBuffer,
  settings: Settings,
  materialId: string,
  paint: SlicePaint | null,
  onProgress: ((progress: SliceProgressUpdate) => void) | null,
): Promise<SliceOutcome> {
  const densityGcm3 =
    settings.materials.find((material) => material.id === materialId)?.densityGcm3 ??
    settings.materials[0]?.densityGcm3 ??
    1.24;

  let preset: Record<string, unknown>;
  let settingsApi: typeof import("three-slicer/settings");
  try {
    [preset, settingsApi] = await Promise.all([
      settingsFor(settings, materialId),
      import("three-slicer/settings"),
    ]);
  } catch (err) {
    return failed("no-preset", err instanceof Error ? err.message : String(err));
  }

  const params = settingsApi.deriveKernelParams(preset) as Record<string, unknown>;
  const diameter = Number(params.filament_diameter) || 1.75;

  let client: SlicerClient;
  try {
    client = await getClient();
  } catch (err) {
    return failed("unavailable", err instanceof Error ? err.message : String(err));
  }

  // Coloured model: register the same STL the slice will use (a copy —
  // prepare transfers its buffer) and load the facet painting, so the
  // kernel partitions each layer per filament and reports per-tool grams.
  // The chosen material applies to every filament; only the tool count is
  // added to the params. A paint failure must not lose the quote: slicing
  // unpainted still gives the total, and the split falls back to area.
  let painted = false;
  if (paint && paint.extruderCount >= 2) {
    try {
      await client.prepare(stl.slice(0));
      const applied = await client.importPaint(paint.facets, paint.hex);
      painted = (applied.applied ?? 0) > 0;
      paintLoaded = painted;
      if (painted) params.extruder_count = paint.extruderCount;
    } catch {
      painted = false;
    }
  } else if (paintLoaded) {
    try {
      await client.clear();
    } catch {
      // A stale selector only matters if the kernel still honours it; the
      // slice below runs single-tool either way.
    }
    paintLoaded = false;
  }

  const TIMEOUT = Symbol("slice-timeout");
  let result: Awaited<ReturnType<SlicerClient["slice"]>> | typeof TIMEOUT;
  // A painted slice's stats carry no time estimate (see gcode-time.ts), so
  // its G-code is kept to integrate the time from. The kernel currently
  // returns it assembled on the result rather than streaming layers; collect
  // streamed chunks too, in case that changes. Unpainted slices stream and
  // are discarded layer by layer as before.
  const streamedGcode: string[] = [];
  // The kernel reports real progress (layers done of total) for painted and
  // unpainted slices alike; forward it, throttled to whole-percent changes
  // so a tall model does not re-render the quote card per layer.
  onProgress?.({ phase: "slicing", fraction: null });
  let lastPercent = -1;
  try {
    result = await Promise.race([
      client.slice(stl, params, {
        onProgress: (done, total) => {
          if (!onProgress || !(total > 0)) return;
          const fraction = Math.min(1, Math.max(0, done / total));
          const percent = Math.round(fraction * 100);
          if (percent === lastPercent) return;
          lastPercent = percent;
          onProgress({ phase: "slicing", fraction });
        },
        onLayer: (layer) => {
          if (painted && layer.gcode) streamedGcode.push(layer.gcode);
        },
      }),
      new Promise<typeof TIMEOUT>((resolve) => setTimeout(() => resolve(TIMEOUT), SLICE_TIMEOUT_MS)),
    ]);
  } catch (err) {
    return failed("slicer-error", err instanceof Error ? err.message : String(err));
  }
  if (result === TIMEOUT) {
    // The worker is still busy in WASM and cannot be reused.
    paintLoaded = false;
    resetClient();
    return failed("timeout", `no result within ${Math.round(SLICE_TIMEOUT_MS / 1000)} s`);
  }
  if (result.error) return failed("slicer-error", String(result.error));
  // A painted slice still has its G-code time integration ahead of it.
  onProgress?.({ phase: "pricing", fraction: 1 });

  const filamentMm = Number(result.stats?.filament_mm);
  const seconds = resolveSliceSeconds(
    result.stats?.time_estimate,
    result.gcode ?? (streamedGcode.length ? streamedGcode.join("") : null),
  );
  if (!Number.isFinite(filamentMm) || filamentMm <= 0 || seconds === null) {
    return failed("empty-result");
  }

  const extrudedMm3 = filamentMm * Math.PI * (diameter / 2) ** 2;
  const grams = (extrudedMm3 / 1000) * densityGcm3;
  if (!Number.isFinite(grams) || grams <= 0) return failed("empty-result");

  const gramsPerMm = (Math.PI * (diameter / 2) ** 2 * densityGcm3) / 1000;
  const byTool = painted && Array.isArray(result.stats?.filament_mm_by_tool)
    ? (result.stats.filament_mm_by_tool as unknown[])
    : null;
  const filaments = byTool
    ? byTool.map((mm) => {
        const value = Number(mm);
        return Number.isFinite(value) && value > 0
          ? { grams: value * gramsPerMm, metres: value / 1000 }
          : { grams: 0, metres: 0 };
      })
    : null;
  const purgeMm = Number(result.stats?.filament_mm_purge);

  return {
    slice: {
      grams,
      metres: filamentMm / 1000,
      seconds,
      slicer: BROWSER_SLICER_NAME,
      layers: Number(result.stats?.layers) || 0,
      filaments: filaments && filaments.some((f) => f.grams > 0) ? filaments : null,
      purgeGrams: Number.isFinite(purgeMm) && purgeMm > 0 ? purgeMm * gramsPerMm : 0,
    },
    failure: null,
  };
}
