/**
 * Print time from G-code, for slices whose kernel stats carry none.
 *
 * three-slicer's multi-material path reports per-tool filament and purge
 * but no `time_estimate` at all (verified headless 2026-12-27: painted
 * slices with 2, 4, 10 and 16 extruders all return filament stats and no
 * time, while the same model unpainted returns a full time breakdown).
 * The painted slice does return its assembled G-code, so the time is
 * integrated from the moves instead: distance over feedrate per move,
 * dwells added. Acceleration is ignored, which measured 2.5–6 % under
 * the kernel's own single-tool estimates on probe models, so a flat
 * calibration factor brings it in line.
 */
export const GCODE_TIME_CALIBRATION = 1.05;

/** Seconds of motion in a G-code text, before calibration. */
export function gcodeSeconds(gcode: string): number {
  let x = 0;
  let y = 0;
  let z = 0;
  let e = 0;
  let feedMmMin = 1500;
  let absoluteE = true;
  let seconds = 0;

  for (const rawLine of gcode.split("\n")) {
    const line = rawLine.split(";", 1)[0].trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0].toUpperCase();
    const arg = (letter: string): number | null => {
      for (const part of parts.slice(1)) {
        if (part[0]?.toUpperCase() === letter) {
          const value = parseFloat(part.slice(1));
          return Number.isFinite(value) ? value : null;
        }
      }
      return null;
    };

    if (cmd === "M82") absoluteE = true;
    else if (cmd === "M83") absoluteE = false;
    else if (cmd === "G92") {
      const nextE = arg("E");
      if (nextE !== null) e = nextE;
    } else if (cmd === "G4") {
      seconds += (arg("S") ?? 0) + (arg("P") ?? 0) / 1000;
    } else if (cmd === "G0" || cmd === "G1" || cmd === "G2" || cmd === "G3") {
      const feed = arg("F");
      if (feed && feed > 0) feedMmMin = feed;
      const nextX = arg("X") ?? x;
      const nextY = arg("Y") ?? y;
      const nextZ = arg("Z") ?? z;
      const nextE = arg("E");
      const deltaE = nextE === null ? 0 : absoluteE ? nextE - e : nextE;
      if (nextE !== null) e = absoluteE ? nextE : e + nextE;
      // Extrusion-only moves (retract/prime) travel the E distance; a
      // printing move's E is shorter than its XY path, so the max is the
      // move's duration either way.
      const distance = Math.max(Math.hypot(nextX - x, nextY - y, nextZ - z), Math.abs(deltaE));
      if (distance > 0) seconds += distance / (feedMmMin / 60);
      x = nextX;
      y = nextY;
      z = nextZ;
    }
  }
  return seconds;
}

/**
 * The slice's print seconds: the kernel's estimate when it reports one,
 * else the calibrated G-code integration. Null when neither exists.
 */
export function resolveSliceSeconds(
  statsTimeEstimate: unknown,
  gcode: string | null | undefined,
): number | null {
  const stats = Number(statsTimeEstimate);
  if (Number.isFinite(stats) && stats > 0) return stats;
  if (!gcode) return null;
  const computed = gcodeSeconds(gcode) * GCODE_TIME_CALIBRATION;
  return Number.isFinite(computed) && computed > 0 ? computed : null;
}
