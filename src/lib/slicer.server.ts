import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Settings } from "./pricing.config";

/**
 * Server-side slicing with CuraEngine.
 *
 * OrcaSlicer was tried first (AppImage under /opt): its Linux build needs a
 * full WebKitGTK 4.1 / GStreamer / FFmpeg 7 / GL desktop stack that this
 * headless machine does not have, and the AppImage refuses to start without
 * it. CuraEngine is the same engine Cura uses, ships as a single headless
 * binary, and gives real grams and seconds from an actual slice.
 *
 * Everything lives outside /home (which is small and permanent) and is put
 * back by /home/team/shared/reinstall-curaengine.sh after a rebuild. When a
 * rebuild has wiped it, the first quote that needs a slice starts that script
 * in the background (see ensureSlicer) and answers with the geometry estimate;
 * the next quote slices for real.
 */
const ROOT = "/opt/curaengine/root";
const ENGINE = `${ROOT}/CuraEngine`;
const LOADER = "/lib64/ld-linux-x86-64.so.2";
const PROFILE = `${ROOT}/profiles/noty.def.json`;

const INSTALLER = "/home/team/shared/reinstall-curaengine.sh";
const INSTALL_LOG = "/tmp/curaengine-reinstall.log";
/** How long one quote is willing to wait for a freshly started install. */
const INSTALL_WAIT_MS = 6_000;
const INSTALL_POLL_MS = 500;
/** Do not relaunch the installer more often than this after a failed attempt. */
const INSTALL_COOLDOWN_MS = 10 * 60_000;

const TIMEOUT_MS = 60_000;
/** Bigger meshes than this fall back to the geometry estimate. */
export const MAX_SLICE_BYTES = 60 * 1024 * 1024;

export const SLICER_NAME = "CuraEngine 5.14";

/** Real numbers straight off the slicer. */
export type SlicedNumbers = {
  grams: number;
  metres: number;
  seconds: number;
  slicer: string;
};

export function slicerAvailable(): boolean {
  try {
    return existsSync(ENGINE) && existsSync(PROFILE) && existsSync(LOADER);
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Set while our reinstall script is running, so no slice starts on a half-extracted engine. */
let installing = false;
let lastAttemptAt = 0;

function launchInstaller(): void {
  installing = true;
  lastAttemptAt = Date.now();
  try {
    const log = openSync(INSTALL_LOG, "a");
    const child = spawn("bash", [INSTALLER], {
      cwd: "/tmp",
      // Detached and unref'd: the install outlives this request, this server
      // process and the terminal it was started from.
      detached: true,
      stdio: ["ignore", log, log],
    });
    const done = () => {
      installing = false;
    };
    child.on("error", done);
    child.on("exit", done);
    child.unref();
    closeSync(log);
    console.log(`[slicer] CuraEngine missing — running ${INSTALLER} in the background (log: ${INSTALL_LOG}).`);
  } catch (error) {
    installing = false;
    console.error("[slicer] could not start the CuraEngine installer:", error);
  }
}

/**
 * Make sure the slicer is on disk, starting the reinstall script once if a
 * machine rebuild has wiped it.
 *
 * The caller never hangs: at most one quote waits INSTALL_WAIT_MS for a fresh
 * install (a full install downloads ~370 MB, so usually it does not finish in
 * time and that quote answers with the geometry estimate). Every later quote
 * finds the engine already there and slices for real. Concurrent quotes during
 * an install return straight away, and a failed attempt is not retried for
 * INSTALL_COOLDOWN_MS.
 */
export async function ensureSlicer(): Promise<boolean> {
  if (slicerAvailable() && !installing) return true;
  if (installing) return false;
  if (lastAttemptAt > 0 && Date.now() - lastAttemptAt < INSTALL_COOLDOWN_MS) return false;

  launchInstaller();
  const deadline = Date.now() + INSTALL_WAIT_MS;
  while (installing && Date.now() < deadline) {
    await sleep(INSTALL_POLL_MS);
  }
  return slicerAvailable() && !installing;
}

/** One profile built from the live admin settings. */
function profileArgs(settings: Settings): string[] {
  const layerHeight = settings.machine.layerHeightMm;
  const printSpeed = settings.machine.printSpeedMmS;
  const supportOn = settings.print.supportDensityPercent > 0 && settings.print.supportOverhangDeg < 90;
  const pairs: [string, string | number][] = [
    // Per-extruder settings the bare definition leaves unset; 0 is the Cura default.
    ["roofing_layer_count", 0],
    ["flooring_layer_count", 0],
    ["layer_height", layerHeight],
    ["layer_height_0", Math.max(layerHeight, Math.min(0.3, layerHeight * 1.5))],
    ["line_width", settings.print.extrusionWidthMm],
    ["wall_line_width_0", settings.print.extrusionWidthMm],
    ["wall_line_width_x", settings.print.extrusionWidthMm],
    ["wall_line_count", settings.print.wallCount],
    ["infill_sparse_density", settings.print.infillPercent],
    ["material_diameter", settings.filamentDiameterMm],
    // The owner's machine, not Cura's defaults. Everything that prints at the
    // general print speed is pinned to it as well, so no Cura default leaks in
    // and the reported print time is the time this machine would really take.
    ["speed_print", printSpeed],
    ["speed_wall_0", printSpeed],
    ["speed_wall_x", printSpeed],
    ["speed_infill", printSpeed],
    ["speed_topbottom", printSpeed],
    ["speed_support", printSpeed],
    ["speed_layer_0", settings.machine.firstLayerSpeedMmS],
    ["speed_travel", settings.machine.travelSpeedMmS],
    ["speed_travel_layer_0", settings.machine.travelSpeedMmS],
    ["support_enable", supportOn ? "true" : "false"],
    ["support_angle", settings.print.supportOverhangDeg],
    ["support_infill_rate", settings.print.supportDensityPercent],
    ["adhesion_type", "none"],
  ];
  return pairs.flatMap(([key, value]) => ["-s", `${key}=${value}`]);
}

function run(args: string[], cwd: string, timeoutMs: number): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(args[0], args.slice(1), {
      cwd,
      env: { ...process.env, LD_LIBRARY_PATH: ROOT },
      stdio: "ignore",
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(-1);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code ?? -1);
    });
  });
}

/** Serialise slices: two cores, and a burst of quotes must not starve the site. */
let chain: Promise<unknown> = Promise.resolve();
const cache = new Map<string, SlicedNumbers>();
const CACHE_LIMIT = 32;

function cacheKey(stl: Uint8Array, settings: Settings, density: number): string {
  const digest = createHash("sha1").update(stl).digest("base64url");
  return [
    digest,
    stl.byteLength,
    settings.print.infillPercent,
    settings.print.wallCount,
    settings.print.extrusionWidthMm,
    settings.print.supportOverhangDeg,
    settings.print.supportDensityPercent,
    settings.machine.layerHeightMm,
    settings.machine.printSpeedMmS,
    settings.machine.firstLayerSpeedMmS,
    settings.machine.travelSpeedMmS,
    settings.filamentDiameterMm,
    density,
  ].join("|");
}

/**
 * Slice a binary STL and read the numbers back out of the G-code.
 * Returns null when the slicer is missing, times out or produces nothing —
 * the caller then falls back to the geometry estimate.
 */
export async function sliceModel(
  stl: Uint8Array,
  settings: Settings,
  densityGcm3: number,
): Promise<SlicedNumbers | null> {
  if (stl.byteLength < 84 || stl.byteLength > MAX_SLICE_BYTES) return null;
  if (!slicerAvailable() || installing) return null;

  const key = cacheKey(stl, settings, densityGcm3);
  const hit = cache.get(key);
  if (hit) return hit;

  const task = chain.then(() => sliceOnce(stl, settings, densityGcm3));
  chain = task.catch(() => null);
  const result = await task;
  if (result) {
    cache.set(key, result);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  }
  return result;
}

async function sliceOnce(
  stl: Uint8Array,
  settings: Settings,
  densityGcm3: number,
): Promise<SlicedNumbers | null> {
  let dir: string | null = null;
  try {
    dir = await mkdtemp(join(tmpdir(), "noty-slice-"));
    const modelPath = join(dir, "model.stl");
    const gcodePath = join(dir, "model.gcode");
    await writeFile(modelPath, stl);

    const code = await run(
      [LOADER, ENGINE, "slice", "-j", PROFILE, ...profileArgs(settings), "-l", modelPath, "-o", gcodePath],
      dir,
      TIMEOUT_MS,
    );
    if (code !== 0) return null;

    const gcode = await readFile(gcodePath, "utf8");
    // CuraEngine writes its own summary at the head of the file.
    const time = /^;TIME:(\d+(?:\.\d+)?)\s*$/m.exec(gcode);
    const filament = /^;Filament used:\s*([\d.]+)\s*m\s*$/m.exec(gcode);
    if (!time || !filament) return null;

    const metres = Number(filament[1]);
    const seconds = Number(time[1]);
    if (!Number.isFinite(metres) || !Number.isFinite(seconds) || metres <= 0 || seconds <= 0) return null;

    const filamentAreaMm2 = Math.PI * (settings.filamentDiameterMm / 2) ** 2;
    const grams = (metres * 1000 * filamentAreaMm2 * densityGcm3) / 1000;
    if (!Number.isFinite(grams) || grams <= 0) return null;

    return { grams, metres, seconds, slicer: SLICER_NAME };
  } catch {
    return null;
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
